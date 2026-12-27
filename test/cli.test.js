import { describe, it } from 'node:test';
import assert from 'node:assert';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createMockServer } from '../lib/mock-server.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '../bin/cli.js');

describe('CLI End-to-End', () => {
  it('displays version number with --version', async () => {
    const { stdout } = await execFileAsync(process.execPath, [cliPath, '--version']);
    assert.strictEqual(stdout.trim(), '1.0.0');
  });

  it('displays help documentation with --help', async () => {
    const { stdout } = await execFileAsync(process.execPath, [cliPath, '--help']);
    assert(stdout.includes('USAGE'));
    assert(stdout.includes('sse-lens'));
    assert(stdout.includes('COMMANDS'));
  });

  it('runs assert command successfully against local mock stream', async () => {
    const mock = createMockServer({ tps: 50, text: 'Test assertion passes.' });
    const { url } = await mock.listen(0);

    try {
      const { stdout } = await execFileAsync(process.execPath, [
        cliPath,
        'assert',
        `${url}/sse`,
        '--max-ttft', '2000',
        '--min-tps', '5',
        '--require-healthy'
      ]);
      assert(stdout.includes('PASSED'));
    } finally {
      await mock.close();
    }
  });

  it('exits with code 1 when assertion threshold fails', async () => {
    const mock = createMockServer({ tps: 20, text: 'Threshold test.' });
    const { url } = await mock.listen(0);

    try {
      await execFileAsync(process.execPath, [
        cliPath,
        'assert',
        `${url}/sse`,
        '--min-tps', '9999' // Impossible threshold
      ]);
      assert.fail('Expected CLI to exit with code 1');
    } catch (err) {
      assert.strictEqual(err.code, 1);
      assert(err.stdout.includes('FAILED') || err.stderr.includes('FAILED'));
    } finally {
      await mock.close();
    }
  });

  it('exits with code 1 on --format-json when assertion threshold fails', async () => {
    const mock = createMockServer({ tps: 20, text: 'JSON exit code test.' });
    const { url } = await mock.listen(0);

    try {
      await execFileAsync(process.execPath, [
        cliPath,
        'assert',
        `${url}/sse`,
        '--min-tps', '999999',
        '--format-json'
      ]);
      assert.fail('Expected CLI to exit with code 1 on failed JSON assertion');
    } catch (err) {
      assert.strictEqual(err.code, 1);
      const parsed = JSON.parse(err.stdout);
      assert.strictEqual(parsed.passed, false);
      assert(parsed.failures.length > 0);
    } finally {
      await mock.close();
    }
  });

  it('uses POST automatically when json option is passed to probeSSEStream', async () => {
    const http = await import('node:http');
    const { probeSSEStream } = await import('../lib/inspector.js');
    let receivedMethod = null;
    const srv = http.createServer((req, res) => {
      receivedMethod = req.method;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"text":"ok"}\n\n');
      res.end();
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    try {
      await probeSSEStream(`http://127.0.0.1:${port}/stream`, { json: { prompt: 'hi' } });
      assert.strictEqual(receivedMethod, 'POST');
    } finally {
      srv.close();
    }
  });

  it('fails --max-ttft when stream emits zero text tokens', async () => {
    const http = await import('node:http');
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    try {
      await execFileAsync(process.execPath, [
        cliPath,
        'assert',
        `http://127.0.0.1:${port}/empty`,
        '--max-ttft', '500',
        '--format-json'
      ]);
      assert.fail('Expected zero-token stream to fail --max-ttft');
    } catch (err) {
      assert.strictEqual(err.code, 1);
      const parsed = JSON.parse(err.stdout);
      assert.strictEqual(parsed.passed, false);
    } finally {
      srv.close();
    }
  });
});

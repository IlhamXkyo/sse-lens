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
});

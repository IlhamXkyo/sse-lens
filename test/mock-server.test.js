import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createMockServer } from '../lib/mock-server.js';
import { probeSSEStream } from '../lib/inspector.js';

describe('createMockServer & probeSSEStream integration', () => {
  let mock;
  let baseUrl;

  before(async () => {
    mock = createMockServer({
      tps: 40,
      jitterMs: 5,
      text: 'Alpha beta gamma delta epsilon zeta.'
    });
    const info = await mock.listen(0);
    baseUrl = info.url;
  });

  after(async () => {
    await mock.close();
  });

  it('probes /sse endpoint and streams tokens with healthy metrics', async () => {
    const receivedTokens = [];
    const result = await probeSSEStream(`${baseUrl}/sse`, {
      onToken: (tok) => receivedTokens.push(tok)
    });

    assert.strictEqual(result.metrics.statusCode, 200);
    assert(result.events.length >= 6);
    assert(receivedTokens.length >= 6);
    assert(result.text.includes('Alpha'));
    assert(result.metrics.ttftMs !== null);
    assert(result.metrics.throughput.tps > 0);
    assert.strictEqual(result.diagnostics.isHealthy, true);
  });

  it('probes OpenAI formatted endpoint /v1/chat/completions', async () => {
    const result = await probeSSEStream(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      json: { model: 'mock-llm', stream: true }
    });

    assert.strictEqual(result.metrics.statusCode, 200);
    assert(result.text.includes('gamma'));
    assert(result.events.some(e => e.data === '[DONE]'));
  });

  it('detects proxy buffering on /buffered-trap', async () => {
    const result = await probeSSEStream(`${baseUrl}/buffered-trap`);
    assert.strictEqual(result.metrics.statusCode, 200);
    // Buffered trap releases massive batch at once
    assert.strictEqual(result.diagnostics.proxyBufferingSuspected, true);
  });
});

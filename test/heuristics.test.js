import { describe, it } from 'node:test';
import assert from 'node:assert';
import { analyzeStreamDiagnostics } from '../lib/heuristics.js';

describe('analyzeStreamDiagnostics', () => {
  it('flags invalid Content-Type when header is missing or wrong', () => {
    const metrics = {
      ttfbMs: 100,
      ttftMs: 120,
      chunkCount: 2,
      eventCount: 2,
      latency: { avgMs: 20, jitterMs: 2 }
    };
    const diag = analyzeStreamDiagnostics(metrics, { 'content-type': 'application/json' }, [100]);

    assert.strictEqual(diag.isHealthy, false);
    const hasContentTypeErr = diag.issues.some(i => i.code === 'INVALID_CONTENT_TYPE');
    assert.strictEqual(hasContentTypeErr, true);
  });

  it('detects proxy buffering when initial chunk is massive or batched near 0ms', () => {
    const metrics = {
      ttfbMs: 600,
      ttftMs: 610,
      chunkCount: 5,
      eventCount: 5,
      interChunkLatencies: [0.2, 0.4, 0.1, 0.3],
      latency: { avgMs: 0.25, jitterMs: 0.1 }
    };
    const headers = {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache'
    };
    const diag = analyzeStreamDiagnostics(metrics, headers, [4500, 100, 100]);

    assert.strictEqual(diag.proxyBufferingSuspected, true);
    assert.strictEqual(diag.isHealthy, false);
    const issue = diag.issues.find(i => i.code === 'PROXY_BUFFERING_SUSPECTED');
    assert(issue !== undefined);
  });

  it('passes cleanly for well-behaved SSE streaming endpoints', () => {
    const metrics = {
      ttfbMs: 120,
      ttftMs: 150,
      chunkCount: 10,
      eventCount: 10,
      interChunkLatencies: [30, 32, 29, 31, 30, 28, 33, 31, 30],
      latency: { avgMs: 30.4, jitterMs: 1.5 }
    };
    const headers = {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no'
    };
    const diag = analyzeStreamDiagnostics(metrics, headers, [50, 50, 50]);

    assert.strictEqual(diag.isHealthy, true);
    assert.strictEqual(diag.issues.length, 0);
  });
});

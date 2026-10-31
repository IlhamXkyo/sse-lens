import { describe, it } from 'node:test';
import assert from 'node:assert';
import { StreamTelemetry } from '../lib/telemetry.js';

describe('StreamTelemetry', () => {
  it('correctly calculates percentiles', () => {
    const data = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const p50 = StreamTelemetry.percentile(data, 50);
    const p90 = StreamTelemetry.percentile(data, 90);
    const p99 = StreamTelemetry.percentile(data, 99);

    assert.strictEqual(p50, 55);
    assert.strictEqual(p90, 91);
    assert(p99 > 95);
  });

  it('tracks token counts, bytes, and metrics accurately', () => {
    const tel = new StreamTelemetry();
    tel.start();
    tel.recordHeaders(200, { 'content-type': 'text/event-stream' });

    tel.recordRawChunk(25);
    tel.recordEvent({ event: 'message', data: 'hello world' }, { text: 'hello world' });

    tel.recordRawChunk(30);
    tel.recordEvent({ event: 'message', data: 'more tokens stream' }, { text: 'more tokens stream' });

    tel.end();
    const metrics = tel.getMetrics();

    assert.strictEqual(metrics.statusCode, 200);
    assert.strictEqual(metrics.chunkCount, 2);
    assert.strictEqual(metrics.eventCount, 2);
    assert.strictEqual(metrics.totalBytes, 55);
    assert(metrics.tokenCount >= 2);
    assert(metrics.accumulatedTextLength > 0);
    assert(metrics.ttftMs !== null);
    assert(metrics.throughput.tps >= 0);
  });
});

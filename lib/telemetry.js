/**
 * Precision Stream Telemetry Collector
 * Tracks microsecond-accurate timing, token throughput, and latency distribution.
 */
export class StreamTelemetry {
  constructor() {
    this.startTimeNs = null;
    this.ttfbNs = null;
    this.ttftNs = null;
    this.endTimeNs = null;

    this.lastChunkTimeNs = null;
    this.interChunkLatencies = []; // in milliseconds

    this.totalBytes = 0;
    this.chunkCount = 0;
    this.eventCount = 0;
    this.tokenCount = 0;
    this.accumulatedText = '';

    this.headers = null;
    this.statusCode = null;
  }

  start() {
    this.startTimeNs = process.hrtime.bigint();
    this.lastChunkTimeNs = this.startTimeNs;
  }

  recordHeaders(statusCode, headers) {
    if (!this.ttfbNs) {
      this.ttfbNs = process.hrtime.bigint();
    }
    this.statusCode = statusCode;
    this.headers = headers;
  }

  recordRawChunk(byteLength) {
    const now = process.hrtime.bigint();
    if (!this.ttfbNs) {
      this.ttfbNs = now;
    }

    if (this.lastChunkTimeNs) {
      const deltaMs = Number(now - this.lastChunkTimeNs) / 1_000_000;
      this.interChunkLatencies.push(deltaMs);
    }

    this.lastChunkTimeNs = now;
    this.chunkCount++;
    this.totalBytes += byteLength;
  }

  recordEvent(eventObj, deltaContent = null) {
    const now = process.hrtime.bigint();
    this.eventCount++;

    const text = deltaContent?.text || '';
    if (text.length > 0) {
      if (!this.ttftNs) {
        this.ttftNs = now;
      }
      this.accumulatedText += text;
      // Heuristic token estimation: ~1 token per 4 characters, or whitespace-based token split
      // If single token delta, at least 1 token
      const estimatedTokens = Math.max(1, Math.round(text.length / 3.8));
      this.tokenCount += estimatedTokens;
    }
  }

  end() {
    this.endTimeNs = process.hrtime.bigint();
  }

  /**
   * Calculate percentile from sorted numeric array
   * @param {number[]} sorted 
   * @param {number} p (0 to 100)
   */
  static percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const index = (p / 100) * (sorted.length - 1);
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    const weight = index - lower;
    if (upper >= sorted.length) return sorted[lower];
    return sorted[lower] * (1 - weight) + sorted[upper] * weight;
  }

  /**
   * Produce comprehensive performance snapshot
   */
  getMetrics() {
    const end = this.endTimeNs || process.hrtime.bigint();
    const start = this.startTimeNs || end;

    const totalDurationMs = Number(end - start) / 1_000_000;
    const ttfbMs = this.ttfbNs ? Number(this.ttfbNs - start) / 1_000_000 : totalDurationMs;
    const ttftMs = this.ttftNs ? Number(this.ttftNs - start) / 1_000_000 : null;

    // Stream duration is from TTFT (or TTFB) to end
    const streamStartNs = this.ttftNs || this.ttfbNs || start;
    const streamDurationMs = Math.max(0.001, Number(end - streamStartNs) / 1_000_000);

    // Latency percentiles & stats
    const sortedDeltas = [...this.interChunkLatencies].sort((a, b) => a - b);
    const minDelta = sortedDeltas.length > 0 ? sortedDeltas[0] : 0;
    const maxDelta = sortedDeltas.length > 0 ? sortedDeltas[sortedDeltas.length - 1] : 0;
    const sumDelta = sortedDeltas.reduce((acc, val) => acc + val, 0);
    const avgDelta = sortedDeltas.length > 0 ? sumDelta / sortedDeltas.length : 0;

    // Jitter: standard deviation of inter-chunk delays
    let jitter = 0;
    if (sortedDeltas.length > 1) {
      const variance = sortedDeltas.reduce((acc, v) => acc + Math.pow(v - avgDelta, 2), 0) / sortedDeltas.length;
      jitter = Math.sqrt(variance);
    }

    const p50 = StreamTelemetry.percentile(sortedDeltas, 50);
    const p90 = StreamTelemetry.percentile(sortedDeltas, 90);
    const p95 = StreamTelemetry.percentile(sortedDeltas, 95);
    const p99 = StreamTelemetry.percentile(sortedDeltas, 99);

    // Throughput
    const streamSec = streamDurationMs / 1000;
    const tps = streamSec > 0 ? Number((this.tokenCount / streamSec).toFixed(2)) : 0;
    const cps = streamSec > 0 ? Number((this.chunkCount / streamSec).toFixed(2)) : 0;
    const kbps = streamSec > 0 ? Number(((this.totalBytes / 1024) / streamSec).toFixed(2)) : 0;

    return {
      statusCode: this.statusCode,
      totalDurationMs: Number(totalDurationMs.toFixed(2)),
      ttfbMs: Number(ttfbMs.toFixed(2)),
      ttftMs: ttftMs !== null ? Number(ttftMs.toFixed(2)) : null,
      streamDurationMs: Number(streamDurationMs.toFixed(2)),
      totalBytes: this.totalBytes,
      chunkCount: this.chunkCount,
      eventCount: this.eventCount,
      tokenCount: this.tokenCount,
      accumulatedTextLength: this.accumulatedText.length,
      throughput: {
        tps,
        cps,
        kbps
      },
      latency: {
        minMs: Number(minDelta.toFixed(2)),
        maxMs: Number(maxDelta.toFixed(2)),
        avgMs: Number(avgDelta.toFixed(2)),
        jitterMs: Number(jitter.toFixed(2)),
        p50Ms: Number(p50.toFixed(2)),
        p90Ms: Number(p90.toFixed(2)),
        p95Ms: Number(p95.toFixed(2)),
        p99Ms: Number(p99.toFixed(2))
      }
    };
  }
}

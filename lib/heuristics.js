/**
 * Heuristics & Diagnostic Engine for SSE and LLM Streaming
 * Flags protocol violations, reverse proxy buffering traps, and stream health anomalies.
 */

export function analyzeStreamDiagnostics(metrics, headers = {}, rawChunks = []) {
  const issues = [];
  const recommendations = [];

  const lowerHeaders = {};
  if (headers && typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      lowerHeaders[k.toLowerCase()] = String(v).toLowerCase();
    }
  }

  // 1. Content-Type Validation
  const contentType = lowerHeaders['content-type'] || '';
  if (!contentType.includes('text/event-stream')) {
    issues.push({
      code: 'INVALID_CONTENT_TYPE',
      severity: 'error',
      message: `Content-Type is '${contentType || 'missing'}'. WHATWG SSE requires 'text/event-stream'.`
    });
    recommendations.push("Set 'Content-Type: text/event-stream' in your server response headers.");
  }

  // 2. Cache-Control Validation
  const cacheControl = lowerHeaders['cache-control'] || '';
  if (!cacheControl.includes('no-cache')) {
    issues.push({
      code: 'MISSING_NO_CACHE',
      severity: 'warning',
      message: `Cache-Control '${cacheControl || 'none'}' does not specify 'no-cache'. Intermediary caches may buffer stream.`
    });
    recommendations.push("Add 'Cache-Control: no-cache, no-transform' to prevent proxy caching and compression buffering.");
  }

  // 3. Nginx / Reverse Proxy Buffering Heuristic
  const accelBuffering = lowerHeaders['x-accel-buffering'] || '';
  let proxyBufferingSuspected = false;

  // Heuristic: If first chunk is large (> 1000 bytes) and contains multiple events,
  // or if event-to-chunk ratio is high (e.g. >= 8 events packed into <= 2 chunks with TTFB > 150ms),
  // or if initial chunk deltas are all < 3ms after high TTFB (> 200ms)
  if (rawChunks.length > 0 && rawChunks[0] > 1000 && metrics.eventCount >= 5) {
    proxyBufferingSuspected = true;
  } else if (metrics.chunkCount <= 3 && metrics.eventCount >= 8 && metrics.ttfbMs > 150) {
    proxyBufferingSuspected = true;
  }

  if (metrics.interChunkLatencies && metrics.interChunkLatencies.length >= 4) {
    const initialDeltas = metrics.interChunkLatencies.slice(0, 4);
    const allNearZero = initialDeltas.every(d => d < 3.0);
    if (metrics.ttfbMs > 200 && allNearZero) {
      proxyBufferingSuspected = true;
    }
  }

  if (proxyBufferingSuspected) {
    issues.push({
      code: 'PROXY_BUFFERING_SUSPECTED',
      severity: 'error',
      message: 'Reverse proxy buffering detected. Chunks arrived batched together instead of streaming in real time.'
    });
    if (accelBuffering !== 'no') {
      recommendations.push("For Nginx/OpenResty, send header 'X-Accel-Buffering: no' to disable proxy buffer.");
    }
    recommendations.push("Check CDN / reverse proxy settings (Cloudflare, Traefik, AWS ALB) to disable response buffering for SSE paths.");
  }

  // 4. Time to First Token (TTFT) Evaluation
  if (metrics.ttftMs !== null && metrics.ttftMs > 2500) {
    issues.push({
      code: 'HIGH_TTFT',
      severity: 'warning',
      message: `Time to First Token is high (${metrics.ttftMs}ms). Users will perceive noticeable initial delay.`
    });
    recommendations.push("Profile backend prompt preprocessing, prompt caching, or initial model inference queue.");
  }

  // 5. Stream Throughput & Jitter
  if (metrics.latency && metrics.latency.avgMs > 0) {
    if (metrics.latency.jitterMs > metrics.latency.avgMs * 2.5 && metrics.chunkCount > 5) {
      issues.push({
        code: 'HIGH_STREAM_JITTER',
        severity: 'warning',
        message: `High inter-chunk jitter (${metrics.latency.jitterMs}ms vs avg ${metrics.latency.avgMs}ms). Output pacing is erratic.`
      });
      recommendations.push("Investigate server event-loop contention or socket TCP nagle algorithm (ensure TCP_NODELAY is active).");
    }
  }

  // 6. Zero Events
  if (metrics.eventCount === 0 && metrics.chunkCount > 0) {
    issues.push({
      code: 'ZERO_PARSED_EVENTS',
      severity: 'error',
      message: 'Received network chunks, but zero valid SSE events were parsed. Check line endings and double newline delimiters.'
    });
    recommendations.push("Ensure SSE frames end with two consecutive newlines ('\\n\\n').");
  }

  const isHealthy = issues.filter(i => i.severity === 'error').length === 0;

  return {
    isHealthy,
    proxyBufferingSuspected,
    issueCount: issues.length,
    issues,
    recommendations
  };
}

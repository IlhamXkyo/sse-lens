/**
 * Terminal & Telemetry Reporter for sse-lens
 * Provides ANSI styled dashboards, real-time live token tickers, and CI JSON output.
 */

const isColorSupported = !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR);

export const colors = {
  reset: isColorSupported ? '\x1b[0m' : '',
  bold: isColorSupported ? '\x1b[1m' : '',
  dim: isColorSupported ? '\x1b[2m' : '',
  cyan: isColorSupported ? '\x1b[36m' : '',
  green: isColorSupported ? '\x1b[32m' : '',
  yellow: isColorSupported ? '\x1b[33m' : '',
  red: isColorSupported ? '\x1b[31m' : '',
  magenta: isColorSupported ? '\x1b[35m' : '',
  blue: isColorSupported ? '\x1b[34m' : '',
  gray: isColorSupported ? '\x1b[90m' : ''
};

export function formatDuration(ms) {
  if (ms === null || ms === undefined) return 'N/A';
  if (ms < 1000) return `${ms.toFixed(1)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(2)} KB`;
}

export function renderBanner() {
  return `${colors.bold}${colors.cyan}sse-lens${colors.reset} ${colors.gray}v1.0.0${colors.reset} ${colors.dim}Server-Sent Events & LLM Stream Profiler${colors.reset}\n`;
}

export function renderSummaryReport(metrics, diagnostics, targetUrl) {
  const c = colors;
  const lines = [];

  lines.push('\n' + c.dim + '─'.repeat(64) + c.reset);
  lines.push(`${c.bold}${c.cyan} STREAM TELEMETRY SUMMARY${c.reset} ${c.dim}(${targetUrl})${c.reset}`);
  lines.push(c.dim + '─'.repeat(64) + c.reset);

  // Status & Timing Section
  const ttftColor = metrics.ttftMs === null ? c.red : (metrics.ttftMs < 600 ? c.green : (metrics.ttftMs < 1800 ? c.yellow : c.red));
  const ttfbColor = metrics.ttfbMs < 300 ? c.green : (metrics.ttfbMs < 800 ? c.yellow : c.red);

  lines.push(`  ${c.dim}Status Code     :${c.reset} ${metrics.statusCode === 200 ? c.green + '200 OK' : c.yellow + metrics.statusCode}${c.reset}`);
  lines.push(`  ${c.dim}Total Duration  :${c.reset} ${formatDuration(metrics.totalDurationMs)} ${c.dim}(Stream: ${formatDuration(metrics.streamDurationMs)})${c.reset}`);
  lines.push(`  ${c.dim}TTFB (First Byte):${c.reset} ${ttfbColor}${formatDuration(metrics.ttfbMs)}${c.reset}`);
  lines.push(`  ${c.dim}TTFT (First Token):${c.reset} ${ttftColor}${formatDuration(metrics.ttftMs)}${c.reset}`);

  lines.push(c.dim + '─'.repeat(64) + c.reset);
  // Volume & Throughput Section
  const tpsColor = metrics.throughput.tps > 20 ? c.green : (metrics.throughput.tps > 10 ? c.yellow : c.cyan);

  lines.push(`  ${c.dim}Token Output    :${c.reset} ${c.bold}${metrics.tokenCount}${c.reset} tokens ${c.dim}(~${metrics.accumulatedTextLength} chars)${c.reset}`);
  lines.push(`  ${c.dim}Stream Rate     :${c.reset} ${tpsColor}${c.bold}${metrics.throughput.tps} tok/s${c.reset} ${c.dim}| ${metrics.throughput.cps} chunks/s | ${metrics.throughput.kbps} KB/s${c.reset}`);
  lines.push(`  ${c.dim}Frames / Bytes  :${c.reset} ${metrics.eventCount} events ${c.dim}(${metrics.chunkCount} raw chunks, ${formatBytes(metrics.totalBytes)})${c.reset}`);

  lines.push(c.dim + '─'.repeat(64) + c.reset);
  // Latency & Jitter Section
  const lat = metrics.latency;
  lines.push(`  ${c.dim}Inter-Chunk Delay:${c.reset} Avg: ${lat.avgMs.toFixed(1)}ms | Min: ${lat.minMs.toFixed(1)}ms | Max: ${lat.maxMs.toFixed(1)}ms`);
  lines.push(`  ${c.dim}Percentiles     :${c.reset} P50: ${c.bold}${lat.p50Ms.toFixed(1)}ms${c.reset} | P90: ${lat.p90Ms.toFixed(1)}ms | P95: ${c.bold}${lat.p95Ms.toFixed(1)}ms${c.reset}`);
  lines.push(`  ${c.dim}Stream Jitter   :${c.reset} ${lat.jitterMs > 25 ? c.yellow : c.green}${lat.jitterMs.toFixed(1)}ms${c.reset} ${c.dim}(std-dev)${c.reset}`);

  // Diagnostics Section
  lines.push(c.dim + '─'.repeat(64) + c.reset);
  if (diagnostics.isHealthy) {
    lines.push(`  ${c.green}${c.bold}[PASS] Stream Protocol Compliant${c.reset} ${c.dim}(Zero buffering or framing violations)${c.reset}`);
  } else {
    lines.push(`  ${c.red}${c.bold}[WARN] Stream Protocol Issues Detected (${diagnostics.issues.length})${c.reset}`);
  }

  for (const issue of diagnostics.issues) {
    const icon = issue.severity === 'error' ? `${c.red}[ERR]` : `${c.yellow}[WARN]`;
    lines.push(`    ${icon} [${issue.code}]${c.reset} ${issue.message}`);
  }

  if (diagnostics.recommendations.length > 0) {
    lines.push(`  ${c.cyan}Actionable Recommendations:${c.reset}`);
    for (const rec of diagnostics.recommendations) {
      lines.push(`    ${c.cyan}->${c.reset} ${rec}`);
    }
  }

  lines.push(c.dim + '─'.repeat(64) + c.reset + '\n');
  return lines.join('\n');
}

export function formatJsonReport(metrics, diagnostics, targetUrl) {
  return JSON.stringify({
    targetUrl,
    timestamp: new Date().toISOString(),
    metrics,
    diagnostics
  }, null, 2);
}

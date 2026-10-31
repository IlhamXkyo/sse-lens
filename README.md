# sse-lens

> **Zero-dependency CLI for profiling, benchmarking, and debugging Server-Sent Events (SSE) and LLM stream responses.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)
[![Tests Passing](https://img.shields.io/badge/tests-22%2F22%20passing-green.svg)](test)

---

## The Problem It Solves

When developing LLM-powered applications, AI agent backends, or real-time streaming APIs (FastAPI, Express, OpenAI proxies, Ollama, LangChain, Vercel AI SDK), debugging stream health is notoriously frustrating:

1. **`curl -N` Dumps Unformatted Noise**: It prints raw fragmented JSON frames across lines without reassembling text deltas, computing token velocities, or calculating latency statistics.
2. **The Reverse Proxy Buffering Trap**: Intermediary proxies (Nginx, Cloudflare, Traefik, AWS ALB) often default to buffering responses in 4KB/8KB memory slabs. Instead of smooth word-by-word streaming, clients receive 40 words all at once after a 2-second stall, ruining end-user experience.
3. **Zero CI Stream SLA Gates**: Teams track latency on standard REST requests, but have zero automated assertions in CI/CD to prevent regressions in **Time to First Token (TTFT)** or **Tokens Per Second (TPS)**.

**`sse-lens`** solves this with a lightweight, zero-dependency CLI that runs instantly in terminal or CI.

---

## Quickstart (30 Seconds)

Profile any streaming endpoint directly using `npx`:

```bash
# Direct live stream profiling
npx sse-lens https://api.openai.com/v1/chat/completions \
  --json '{"model":"gpt-4o","stream":true,"messages":[{"role":"user","content":"Explain quantum tunneling"}]}' \
  -H "Authorization: Bearer $OPENAI_API_KEY"
```

Or install globally:

```bash
npm install -g sse-lens
```

---

## Live CLI Telemetry Output

```text
sse-lens v1.0.0 Server-Sent Events & LLM Stream Profiler
Connecting to: http://localhost:8000/v1/chat/completions

Quantum tunneling is a quantum mechanical phenomenon where a subatomic particle...
────────────────────────────────────────────────────────────────
 STREAM TELEMETRY SUMMARY (http://localhost:8000/v1/chat/completions)
────────────────────────────────────────────────────────────────
  Status Code     : 200 OK
  Total Duration  : 1.12s (Stream: 940.2ms)
  TTFB (First Byte): 182.4ms
  TTFT (First Token): 183.1ms
────────────────────────────────────────────────────────────────
  Token Output    : 54 tokens (~218 chars)
  Stream Rate     : 57.43 tok/s | 34.03 chunks/s | 2.45 KB/s
  Frames / Bytes  : 32 events (32 raw chunks, 2.30 KB)
────────────────────────────────────────────────────────────────
  Inter-Chunk Delay: Avg: 29.3ms | Min: 18.2ms | Max: 48.1ms
  Percentiles     : P50: 28.4ms | P90: 38.1ms | P95: 42.0ms
  Stream Jitter   : 5.4ms (std-dev)
────────────────────────────────────────────────────────────────
  [PASS] Stream Protocol Compliant (Zero buffering or framing violations)
────────────────────────────────────────────────────────────────
```

---

## Key Features

- **Microsecond Precision Telemetry**: Measures TTFB, TTFT (Time to First Token), stream duration, and total token count with `process.hrtime.bigint()`.
- **Latency Percentile Distribution**: Computes Min, Max, Avg, P50, P90, P95, and jitter (standard deviation) across inter-chunk intervals.
- **Reverse Proxy Buffering Heuristic**: Automatically detects whether an intermediary (Nginx `proxy_buffering on`, Cloudflare, AWS ALB) is buffering stream frames into batch bursts.
- **Protocol & Header Linter**: Audits `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, and `X-Accel-Buffering: no`.
- **CI/CD SLA Assertions**: Enforce hard performance bounds (`--max-ttft 800`, `--min-tps 25`, `--require-healthy`) with non-zero exit codes.
- **Built-in Mock Server**: Spin up a local streaming test server (`sse-lens mock --port 4000 --tps 30`) with configurable pacing and jitter to test client UIs without burning API credits.
- **Universal Stdin Pipe**: Reassemble and profile streams piped from curl, test scripts, or saved log files (`cat stream.txt | sse-lens parse`).
- **Zero Dependencies**: Pure standard Node.js runtime. No bloated `node_modules`.

---

## CLI Command Reference

### 1. `inspect <url>` (Default)
Stream live output and print full telemetry summary:
```bash
# Standard GET stream
sse-lens https://my-backend.internal/events

# Authenticated POST request with JSON payload
sse-lens inspect https://api.anthropic.com/v1/messages \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  --json '{"model":"claude-3-5-sonnet-20241022","max_tokens":1024,"stream":true,"messages":[{"role":"user","content":"Hello"}]}'

# Silent stream (output only the summary table)
sse-lens https://api.openai.com/v1/chat/completions --silent-stream --json '...'

# Machine-readable JSON output for automated scripting
sse-lens https://api.openai.com/v1/chat/completions --format-json --json '...'
```

### 2. `assert <url>` (CI/CD Performance Gate)
Validate that streaming APIs comply with performance budgets:
```bash
sse-lens assert https://staging-api.service.internal/v1/chat/completions \
  --json '{"prompt":"benchmark"}' \
  --max-ttft 750 \
  --min-tps 30 \
  --max-p95 80 \
  --require-healthy
```
Exits with `0` on success, or `1` if any SLA check fails.

### 3. `mock [options]`
Start a zero-config local mock streaming server:
```bash
# Launch on port 4000 with 30 tokens/second emission
sse-lens mock --port 4000 --tps 30 --jitter 10

# Test endpoints provided by mock:
# http://localhost:4000/sse                  (Standard SSE stream)
# http://localhost:4000/v1/chat/completions  (OpenAI format)
# http://localhost:4000/buffered-trap        (Simulated proxy buffering trap)
```

### 4. `parse` (STDIN Pipeline)
Pipe raw SSE data or curl output through the analyzer:
```bash
curl -sN http://localhost:4000/sse | sse-lens parse
```

---

## GitHub Actions CI Workflow

Add streaming SLA verification to your pull request pipeline:

```yaml
name: Streaming API SLA Check
on: [push, pull_request]

jobs:
  benchmark-stream:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Verify Streaming Performance SLA
        run: |
          npx sse-lens assert ${{ secrets.STAGING_LLM_URL }} \
            -H "Authorization: Bearer ${{ secrets.API_TOKEN }}" \
            --json '{"stream":true,"prompt":"Healthcheck"}' \
            --max-ttft 900 \
            --min-tps 20 \
            --require-healthy
```

---

## Node.js Programmatic API

You can also use `sse-lens` as an ESM library in your test suites:

```javascript
import { probeSSEStream, createMockServer } from 'sse-lens';

// Probe an active stream
const result = await probeSSEStream('https://api.my-service.internal/stream', {
  headers: { 'Authorization': 'Bearer token' },
  onToken: (token) => process.stdout.write(token)
});

console.log('TTFT:', result.metrics.ttftMs, 'ms');
console.log('Tokens/sec:', result.metrics.throughput.tps);
console.log('Buffering suspected:', result.diagnostics.proxyBufferingSuspected);
```

---

## Contributing

1. Clone the repository.
2. Run test suite: `npm test` (or `node --test test/*.test.js`).
3. Submit issues and Pull Requests.

---

## License

[MIT](LICENSE) © [IlhamXkyo](https://github.com/IlhamXkyo)

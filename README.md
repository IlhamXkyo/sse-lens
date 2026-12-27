# sse-lens

CLI for inspecting, benchmarking, and asserting Server-Sent Events (SSE) and LLM streaming HTTP responses.

Zero runtime dependencies. Requires Node.js 18+.

## Install & Run

This package is not published on npm. Run from a clone or install from GitHub:

```bash
git clone https://github.com/IlhamXkyo/sse-lens.git
cd sse-lens
npm link
```

Or run directly:

```bash
node bin/cli.js --help
```

## Quickstart

Start the local loopback mock stream and run an inspection or SLA assertion:

```bash
node bin/cli.js mock --port 4000 --tps 30
node bin/cli.js inspect http://127.0.0.1:4000/v1/chat/completions
node bin/cli.js assert http://127.0.0.1:4000/sse --max-ttft 800 --min-tps 15 --format-json
```

When `--json` or `--data` is provided without `-X`, requests default to `POST`.

```bash
sse-lens https://api.openai.com/v1/chat/completions \
  --json '{"model":"gpt-4o","stream":true,"messages":[{"role":"user","content":"Hello"}]}' \
  -H "Authorization: Bearer $OPENAI_API_KEY"
```

## Commands

| Command | Description |
| :--- | :--- |
| `inspect <url>` | Stream response tokens and print latency/throughput summary (default) |
| `assert <url>` | Enforce `--max-ttft`, `--min-tps`, `--max-p95`, and `--require-healthy` (exits `1` on failure, including `--format-json`) |
| `mock` | Start a loopback-only (`127.0.0.1`) mock SSE server (`/sse`, `/v1/chat/completions`, `/buffered-trap`, `/health`) |
| `parse` | Read raw SSE data from `stdin` and print summary telemetry |

Common options: `-H/--header <k:v>`, `-X/--method <verb>`, `-d/--data <str>`, `--json <str>`, `--timeout <ms>`, `--silent-stream`, `--format-json`, `-p/--port <port>`, `--tps <rate>`, `--jitter <ms>`, `--text <string>`.

## Tests

```bash
npm test
```

## Limitations

- Token counts are heuristic estimates (`Math.max(1, Math.round(text.length / 3.8))`), not tokenizer-exact counts from OpenAI, Anthropic, or Gemini.
- Proxy buffering detection uses timing and chunk-size heuristics; local loopback spikes or slow model generation can occasionally trigger false positives.
- `mock` caps emission pacing at 10ms per chunk (maximum effective rate around 100 chunks/s).
- Only `http:` and `https:` URLs are supported.
- `--require-healthy` fails on `error`-level protocol diagnostics (`INVALID_CONTENT_TYPE`, `PROXY_BUFFERING_SUSPECTED`, `ZERO_PARSED_EVENTS`); warnings such as missing `Cache-Control: no-cache` are reported without flipping `isHealthy`.

## License

MIT. See [LICENSE](LICENSE).

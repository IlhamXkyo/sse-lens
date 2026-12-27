#!/usr/bin/env node

import { probeSSEStream } from '../lib/inspector.js';
import { createMockServer } from '../lib/mock-server.js';
import { SSEParser, extractDeltaContent } from '../lib/parser.js';
import { StreamTelemetry } from '../lib/telemetry.js';
import { analyzeStreamDiagnostics } from '../lib/heuristics.js';
import { renderBanner, renderSummaryReport, formatJsonReport, colors } from '../lib/reporter.js';

const argv = process.argv.slice(2);

function printHelp() {
  process.stdout.write(renderBanner());
  process.stdout.write(`
${colors.bold}USAGE${colors.reset}
  $ sse-lens <command|url> [options]

${colors.bold}COMMANDS${colors.reset}
  inspect <url>        Profile an active SSE / LLM stream in real-time (Default)
  assert <url>         Verify SLA thresholds (TTFT, TPS, P95) for CI/CD pipelines
  mock                 Launch local zero-config SSE / LLM streaming mock server
  parse                Read raw SSE stream from STDIN and summarize telemetry
  help, --help, -h     Show this documentation
  --version, -v        Display current version

${colors.bold}OPTIONS${colors.reset}
  -H, --header <k:v>   Custom request header (can be specified multiple times)
  -X, --method <verb>  HTTP method (GET, POST - defaults to POST if body provided)
  -d, --data <payload> Request body payload string
  --json <payload>     JSON request payload string (sets Content-Type: application/json)
  --timeout <ms>       Maximum request timeout in milliseconds (default: 30000)
  --silent-stream      Suppress live token printing; show only the final report
  --format-json        Output final telemetry report as structured JSON

${colors.bold}ASSERTION FLAGS (for 'assert' command)${colors.reset}
  --max-ttft <ms>      Maximum permissible Time to First Token (e.g. --max-ttft 1200)
  --min-tps <num>      Minimum permissible Tokens Per Second (e.g. --min-tps 20)
  --max-p95 <ms>       Maximum permissible P95 inter-chunk latency (e.g. --max-p95 100)
  --require-healthy    Enforce zero protocol warnings or proxy buffering violations

${colors.bold}MOCK SERVER FLAGS (for 'mock' command)${colors.reset}
  -p, --port <port>    Local server port (default: 4000)
  --tps <rate>         Tokens per second emission rate (default: 25)
  --jitter <ms>        Random latency jitter applied per chunk (default: 10)
  --text <string>      Custom text payload to stream

${colors.bold}EXAMPLES${colors.reset}
  $ sse-lens https://api.openai.com/v1/chat/completions --json '{"model":"gpt-4o","stream":true}' -H "Authorization: Bearer \$KEY"
  $ sse-lens assert http://localhost:8000/stream --max-ttft 800 --min-tps 15
  $ sse-lens mock --port 4000 --tps 30
  $ curl -sN http://localhost:4000/sse | sse-lens parse
\n`);
}

function parseCliArgs(args) {
  const result = {
    command: 'inspect',
    url: null,
    headers: {},
    method: null,
    body: null,
    json: null,
    timeoutMs: 30000,
    silentStream: false,
    formatJson: false,
    maxTtft: null,
    minTps: null,
    maxP95: null,
    requireHealthy: false,
    port: 4000,
    tps: 25,
    jitter: 10,
    text: null
  };

  let i = 0;
  while (i < args.length) {
    const arg = args[i];

    if (arg === 'help' || arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    }

    if (arg === '--version' || arg === '-v') {
      process.stdout.write('1.0.0\n');
      process.exit(0);
    }

    if (result.command === 'inspect' && !result.url && ['inspect', 'assert', 'mock', 'parse'].includes(arg)) {
      result.command = arg;
      i++;
      continue;
    }

    if (!result.url && (arg.startsWith('http://') || arg.startsWith('https://'))) {
      result.url = arg;
      i++;
      continue;
    }

    if (arg === '-H' || arg === '--header') {
      const headerStr = args[++i];
      if (headerStr) {
        const idx = headerStr.indexOf(':');
        if (idx !== -1) {
          const key = headerStr.slice(0, idx).trim();
          const val = headerStr.slice(idx + 1).trim();
          result.headers[key] = val;
        }
      }
      i++;
      continue;
    }

    if (arg === '-X' || arg === '--method') {
      result.method = args[++i];
      i++;
      continue;
    }

    if (arg === '-d' || arg === '--data') {
      result.body = args[++i];
      i++;
      continue;
    }

    if (arg === '--json') {
      try {
        result.json = JSON.parse(args[++i]);
      } catch (err) {
        process.stderr.write(`${colors.red}Error:${colors.reset} Invalid JSON argument: ${err.message}\n`);
        process.exit(1);
      }
      i++;
      continue;
    }

    if (arg === '--timeout') {
      const val = Number(args[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        process.stderr.write(`${colors.red}Error:${colors.reset} --timeout must be a positive number of milliseconds.\n`);
        process.exit(1);
      }
      result.timeoutMs = Math.floor(val);
      i++;
      continue;
    }

    if (arg === '--silent-stream') {
      result.silentStream = true;
      i++;
      continue;
    }

    if (arg === '--format-json') {
      result.formatJson = true;
      i++;
      continue;
    }

    if (arg === '--max-ttft') {
      result.maxTtft = parseFloat(args[++i]);
      i++;
      continue;
    }

    if (arg === '--min-tps') {
      result.minTps = parseFloat(args[++i]);
      i++;
      continue;
    }

    if (arg === '--max-p95') {
      result.maxP95 = parseFloat(args[++i]);
      i++;
      continue;
    }

    if (arg === '--require-healthy') {
      result.requireHealthy = true;
      i++;
      continue;
    }

    if (arg === '-p' || arg === '--port') {
      const val = Number(args[++i]);
      if (!Number.isInteger(val) || val < 0 || val > 65535) {
        process.stderr.write(`${colors.red}Error:${colors.reset} --port must be an integer between 0 and 65535.\n`);
        process.exit(1);
      }
      result.port = val;
      i++;
      continue;
    }

    if (arg === '--tps') {
      const val = Number(args[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        process.stderr.write(`${colors.red}Error:${colors.reset} --tps must be a positive number.\n`);
        process.exit(1);
      }
      result.tps = val;
      i++;
      continue;
    }

    if (arg === '--jitter') {
      const val = Number(args[++i]);
      if (!Number.isFinite(val) || val < 0) {
        process.stderr.write(`${colors.red}Error:${colors.reset} --jitter must be a non-negative number.\n`);
        process.exit(1);
      }
      result.jitter = val;
      i++;
      continue;
    }

    if (arg === '--text') {
      result.text = args[++i];
      i++;
      continue;
    }

    // Positional target url
    if (!result.url && !arg.startsWith('-')) {
      result.url = arg;
    }

    i++;
  }

  return result;
}

async function runMock(config) {
  process.stdout.write(renderBanner());
  const mock = createMockServer({
    tps: config.tps,
    jitterMs: config.jitter,
    text: config.text
  });

  const { port, url } = await mock.listen(config.port);
  process.stdout.write(`${colors.green}${colors.bold}Mock SSE Server running at:${colors.reset} ${colors.cyan}${url}${colors.reset}\n`);
  process.stdout.write(`  ${colors.dim}Endpoints:${colors.reset}\n`);
  process.stdout.write(`    ${colors.bold}${url}/sse${colors.reset}                 - Generic SSE text stream (${config.tps} tok/s)\n`);
  process.stdout.write(`    ${colors.bold}${url}/v1/chat/completions${colors.reset}  - OpenAI-compatible delta stream\n`);
  process.stdout.write(`    ${colors.bold}${url}/buffered-trap${colors.reset}        - Reverse-proxy buffering simulation trap\n`);
  process.stdout.write(`    ${colors.bold}${url}/health${colors.reset}               - Health check probe\n\n`);
  process.stdout.write(`${colors.dim}Press Ctrl+C to terminate.${colors.reset}\n`);

  process.on('SIGINT', async () => {
    process.stdout.write('\nShutting down mock server...\n');
    await mock.close();
    process.exit(0);
  });
}

async function runParseStdin(config) {
  const telemetry = new StreamTelemetry();
  const parser = new SSEParser();
  const rawChunkSizes = [];

  telemetry.start();

  process.stdin.setEncoding('utf-8');
  process.stdin.on('data', (chunk) => {
    rawChunkSizes.push(Buffer.byteLength(chunk));
    telemetry.recordRawChunk(Buffer.byteLength(chunk));
    parser.feed(chunk);
  });

  parser.on('event', (eventObj) => {
    const delta = extractDeltaContent(eventObj.data);
    telemetry.recordEvent(eventObj, delta);
    if (!config.silentStream && delta.text) {
      process.stdout.write(delta.text);
    }
  });

  process.stdin.on('end', () => {
    parser.end();
  });

  parser.on('end', () => {
    telemetry.end();
    const metrics = telemetry.getMetrics();
    const diagnostics = analyzeStreamDiagnostics(metrics, {}, rawChunkSizes);

    if (config.formatJson) {
      process.stdout.write(formatJsonReport(metrics, diagnostics, 'STDIN') + '\n');
    } else {
      process.stdout.write(renderSummaryReport(metrics, diagnostics, 'STDIN'));
    }
  });
}

async function runInspect(config) {
  if (!config.url) {
    process.stderr.write(`${colors.red}Error:${colors.reset} Target stream URL is required.\nUse 'sse-lens --help' for usage.\n`);
    process.exit(1);
  }

  if (!config.formatJson) {
    process.stdout.write(renderBanner());
    process.stdout.write(`${colors.dim}Connecting to:${colors.reset} ${colors.cyan}${config.url}${colors.reset}\n\n`);
  }

  try {
    const result = await probeSSEStream(config.url, {
      method: config.method,
      headers: config.headers,
      body: config.body,
      json: config.json,
      timeoutMs: config.timeoutMs,
      onToken: (token) => {
        if (!config.silentStream && !config.formatJson) {
          process.stdout.write(token);
        }
      }
    });

    if (config.formatJson) {
      process.stdout.write(formatJsonReport(result.metrics, result.diagnostics, config.url) + '\n');
    } else {
      process.stdout.write(renderSummaryReport(result.metrics, result.diagnostics, config.url));
    }
  } catch (err) {
    process.stderr.write(`\n${colors.red}${colors.bold}Stream Connection Failure:${colors.reset} ${err.message}\n`);
    process.exit(1);
  }
}

async function runAssert(config) {
  if (!config.url) {
    process.stderr.write(`${colors.red}Error:${colors.reset} Target stream URL is required for assertion check.\n`);
    process.exit(1);
  }

  try {
    const result = await probeSSEStream(config.url, {
      method: config.method,
      headers: config.headers,
      body: config.body,
      json: config.json,
      timeoutMs: config.timeoutMs
    });

    const m = result.metrics;
    const failures = [];

    if (config.maxTtft !== null) {
      if (m.ttftMs === null) {
        failures.push(`TTFT SLA violated: stream emitted zero text tokens (max ${config.maxTtft}ms)`);
      } else if (m.ttftMs > config.maxTtft) {
        failures.push(`TTFT SLA exceeded: ${m.ttftMs}ms > max ${config.maxTtft}ms`);
      }
    }

    if (config.minTps !== null && m.throughput.tps < config.minTps) {
      failures.push(`TPS SLA violated: ${m.throughput.tps} tok/s < min ${config.minTps} tok/s`);
    }

    if (config.maxP95 !== null && m.latency.p95Ms > config.maxP95) {
      failures.push(`P95 Latency SLA exceeded: ${m.latency.p95Ms}ms > max ${config.maxP95}ms`);
    }

    if (config.requireHealthy && !result.diagnostics.isHealthy) {
      failures.push(`Protocol health violations detected: ${result.diagnostics.issues.map(i => i.code).join(', ')}`);
    }

    if (config.formatJson) {
      process.stdout.write(JSON.stringify({
        passed: failures.length === 0,
        failures,
        metrics: m,
        diagnostics: result.diagnostics
      }, null, 2) + '\n');
      process.exit(failures.length === 0 ? 0 : 1);
    } else {
      process.stdout.write(renderBanner());
      process.stdout.write(`${colors.bold}Assertion Results for:${colors.reset} ${config.url}\n`);
      if (failures.length === 0) {
        process.stdout.write(`  ${colors.green}${colors.bold}PASSED:${colors.reset} All stream performance & SLA thresholds satisfied!\n`);
        process.stdout.write(`  TTFT: ${m.ttftMs}ms | TPS: ${m.throughput.tps} tok/s | P95: ${m.latency.p95Ms}ms\n\n`);
        process.exit(0);
      } else {
        process.stdout.write(`  ${colors.red}${colors.bold}FAILED:${colors.reset} ${failures.length} SLA check(s) failed:\n`);
        for (const f of failures) {
          process.stdout.write(`    ${colors.red}[FAIL]${colors.reset} ${f}\n`);
        }
        process.stdout.write('\n');
        process.exit(1);
      }
    }
  } catch (err) {
    process.stderr.write(`${colors.red}Assertion Error:${colors.reset} ${err.message}\n`);
    process.exit(1);
  }
}

async function main() {
  const config = parseCliArgs(argv);

  switch (config.command) {
    case 'mock':
      await runMock(config);
      break;
    case 'parse':
      await runParseStdin(config);
      break;
    case 'assert':
      await runAssert(config);
      break;
    case 'inspect':
    default:
      await runInspect(config);
      break;
  }
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err.message}\n`);
  process.exit(1);
});

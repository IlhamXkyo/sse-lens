import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { SSEParser, extractDeltaContent } from './parser.js';
import { StreamTelemetry } from './telemetry.js';
import { analyzeStreamDiagnostics } from './heuristics.js';

/**
 * Executes a streaming probe against an SSE endpoint
 * @param {string} targetUrl 
 * @param {object} options 
 */
export function probeSSEStream(targetUrl, options = {}) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(targetUrl);
    } catch (err) {
      return reject(new Error(`Invalid URL: ${targetUrl} (${err.message})`));
    }

    const isHttps = parsedUrl.protocol === 'https:';
    const client = isHttps ? https : http;

    const method = (options.method || (options.body ? 'POST' : 'GET')).toUpperCase();
    const headers = {
      'Accept': 'text/event-stream, text/plain, */*',
      'Cache-Control': 'no-cache',
      ...(options.headers || {})
    };

    let postBody = options.body;
    if (options.json && typeof options.json === 'object') {
      postBody = JSON.stringify(options.json);
      headers['Content-Type'] = 'application/json';
    } else if (postBody && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    if (postBody) {
      headers['Content-Length'] = Buffer.byteLength(postBody);
    }

    const telemetry = new StreamTelemetry();
    const parser = new SSEParser();
    const rawChunkSizes = [];
    const collectedEvents = [];

    telemetry.start();

    const requestOptions = {
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method,
      headers
    };

    const req = client.request(requestOptions, (res) => {
      telemetry.recordHeaders(res.statusCode, res.headers);

      res.on('data', (chunk) => {
        const str = chunk.toString('utf-8');
        rawChunkSizes.push(chunk.length);
        telemetry.recordRawChunk(chunk.length);
        parser.feed(str);
      });

      res.on('end', () => {
        parser.end();
      });

      res.on('error', (err) => {
        reject(err);
      });
    });

    const timeoutMs = options.timeoutMs || 30000;
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Stream request timed out after ${timeoutMs}ms`));
    });

    req.on('error', (err) => {
      reject(err);
    });

    parser.on('event', (eventObj) => {
      const delta = extractDeltaContent(eventObj.data);
      telemetry.recordEvent(eventObj, delta);
      collectedEvents.push(eventObj);

      if (options.onToken && delta.text) {
        options.onToken(delta.text, delta);
      }
      if (options.onEvent) {
        options.onEvent(eventObj, delta);
      }
    });

    parser.on('end', () => {
      telemetry.end();
      const metrics = telemetry.getMetrics();
      const diagnostics = analyzeStreamDiagnostics(metrics, telemetry.headers, rawChunkSizes);

      resolve({
        url: targetUrl,
        metrics,
        diagnostics,
        events: collectedEvents,
        text: telemetry.accumulatedText,
        rawChunkSizes
      });
    });

    if (postBody) {
      req.write(postBody);
    }
    req.end();
  });
}

import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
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

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return reject(new Error(`Unsupported protocol: ${parsedUrl.protocol}. Only http: and https: are supported.`));
    }

    const isHttps = parsedUrl.protocol === 'https:';
    const client = isHttps ? https : http;

    const hasJson = options.json !== undefined && options.json !== null && typeof options.json === 'object';
    const method = (options.method || (options.body || hasJson ? 'POST' : 'GET')).toUpperCase();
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
      const decoder = new StringDecoder('utf8');

      res.on('data', (chunk) => {
        const str = decoder.write(chunk);
        rawChunkSizes.push(chunk.length);
        telemetry.recordRawChunk(chunk.length);
        parser.feed(str);
      });

      res.on('end', () => {
        const remaining = decoder.end();
        if (remaining) {
          parser.feed(remaining);
        }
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

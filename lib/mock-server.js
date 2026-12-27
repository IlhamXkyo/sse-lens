import http from 'node:http';

/**
 * Built-in zero-dependency SSE and LLM Stream Mock Server
 * Simulates real-time token streaming with configurable pacing, jitter, and proxy buffering.
 */
export function createMockServer(options = {}) {
  const defaultText = options.text || 'The architecture of distributed systems requires careful balance between latency, throughput, and fault isolation across network partitions.';
  const words = defaultText.split(' ');
  const tps = options.tps || 25;
  const intervalMs = Math.max(10, Math.round(1000 / tps));
  const jitterMs = options.jitterMs || 0;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    // CORS headers for browser testing
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', server: 'sse-lens-mock' }));
      return;
    }

    // Simulated Proxy Buffering Trap
    if (url.pathname === '/buffered-trap') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
      });

      // Sleep 400ms then dump 20 frames all at once
      let closed = false;
      let t2 = null;
      const t1 = setTimeout(() => {
        if (closed || res.writableEnded || res.destroyed) return;
        let dump = '';
        for (let i = 0; i < 20; i++) {
          dump += `event: message\ndata: {"choices":[{"delta":{"content":"chunk_${i} "}}]}\n\n`;
        }
        res.write(dump);
        t2 = setTimeout(() => {
          if (closed || res.writableEnded || res.destroyed) return;
          res.write('data: [DONE]\n\n');
          res.end();
        }, 50);
      }, 400);
      req.on('close', () => {
        closed = true;
        clearTimeout(t1);
        if (t2) clearTimeout(t2);
      });
      return;
    }

    // Standard SSE and LLM Streaming Endpoint
    if (url.pathname === '/sse' || url.pathname === '/v1/chat/completions') {
      const isOpenAI = url.pathname.includes('/v1/chat/completions') || url.searchParams.get('format') === 'openai';

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });

      let wordIndex = 0;
      let closed = false;
      let timer = null;

      req.on('close', () => {
        closed = true;
        if (timer) clearTimeout(timer);
      });

      function sendNextChunk() {
        if (closed || res.writableEnded || res.destroyed) {
          return;
        }
        if (wordIndex >= words.length) {
          if (isOpenAI) {
            res.write('data: [DONE]\n\n');
          }
          res.end();
          return;
        }

        const word = words[wordIndex] + (wordIndex === words.length - 1 ? '' : ' ');
        wordIndex++;

        let payload = '';
        if (isOpenAI) {
          const chunkObj = {
            id: 'chatcmpl-mock',
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: 'mock-llm-v1',
            choices: [{
              index: 0,
              delta: { content: word },
              finish_reason: wordIndex === words.length ? 'stop' : null
            }]
          };
          payload = `data: ${JSON.stringify(chunkObj)}\n\n`;
        } else {
          payload = `event: token\ndata: ${JSON.stringify({ text: word, index: wordIndex })}\n\n`;
        }

        res.write(payload);

        let delay = intervalMs;
        if (jitterMs > 0) {
          const delta = (Math.random() * 2 - 1) * jitterMs;
          delay = Math.max(5, Math.round(intervalMs + delta));
        }

        timer = setTimeout(sendNextChunk, delay);
      }

      // Initial TTFT delay simulation (e.g. 80ms)
      timer = setTimeout(sendNextChunk, 80);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found. Endpoints: /sse, /v1/chat/completions, /buffered-trap, /health');
  });

  return {
    server,
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          const actualPort = server.address().port;
          resolve({
            port: actualPort,
            url: `http://localhost:${actualPort}`
          });
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        server.close(resolve);
      });
    }
  };
}

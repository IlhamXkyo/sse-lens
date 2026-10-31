import { describe, it } from 'node:test';
import assert from 'node:assert';
import { SSEParser, extractDeltaContent } from '../lib/parser.js';

describe('SSEParser', () => {
  it('parses standard single-line data events', () => {
    const parser = new SSEParser();
    const events = [];

    parser.on('event', (ev) => events.push(ev));
    parser.feed('data: hello world\n\n');
    parser.end();

    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].event, 'message');
    assert.strictEqual(events[0].data, 'hello world');
  });

  it('parses multi-line data payloads concatenated with newlines', () => {
    const parser = new SSEParser();
    const events = [];

    parser.on('event', (ev) => events.push(ev));
    parser.feed('event: update\ndata: line 1\ndata: line 2\n\n');
    parser.end();

    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].event, 'update');
    assert.strictEqual(events[0].data, 'line 1\nline 2');
  });

  it('handles chunk fragmentation across network packets', () => {
    const parser = new SSEParser();
    const events = [];

    parser.on('event', (ev) => events.push(ev));
    // Split mid-token and mid-delimiter
    parser.feed('data: hel');
    parser.feed('lo from frag');
    parser.feed('ment\n');
    parser.feed('\n');
    parser.end();

    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].data, 'hello from fragment');
  });

  it('ignores comments and emits comment event for keep-alive pings', () => {
    const parser = new SSEParser();
    const comments = [];
    const events = [];

    parser.on('comment', (c) => comments.push(c));
    parser.on('event', (e) => events.push(e));

    parser.feed(': keepalive ping\ndata: test\n\n');
    parser.end();

    assert.strictEqual(comments.length, 1);
    assert.strictEqual(comments[0], 'keepalive ping');
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].data, 'test');
  });

  it('tracks and persists event IDs until changed', () => {
    const parser = new SSEParser();
    const events = [];

    parser.on('event', (ev) => events.push(ev));
    parser.feed('id: 101\ndata: item 1\n\n');
    parser.feed('data: item 2\n\n');
    parser.end();

    assert.strictEqual(events.length, 2);
    assert.strictEqual(events[0].id, '101');
    assert.strictEqual(events[1].id, '101'); // Persists per SSE spec
  });
});

describe('extractDeltaContent', () => {
  it('extracts OpenAI chat completion deltas', () => {
    const payload = JSON.stringify({
      id: 'chatcmpl-1',
      choices: [{ delta: { content: 'Neural' } }]
    });
    const result = extractDeltaContent(payload);
    assert.strictEqual(result.text, 'Neural');
    assert.strictEqual(result.isDone, false);
  });

  it('recognizes [DONE] marker', () => {
    const result = extractDeltaContent('[DONE]');
    assert.strictEqual(result.text, '');
    assert.strictEqual(result.isDone, true);
  });

  it('extracts Anthropic content block deltas', () => {
    const payload = JSON.stringify({
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: 'Synthesizing...' }
    });
    const result = extractDeltaContent(payload);
    assert.strictEqual(result.text, 'Synthesizing...');
    assert.strictEqual(result.isDone, false);
  });

  it('extracts Ollama response streams', () => {
    const payload = JSON.stringify({
      response: 'Ollama chunk',
      done: false
    });
    const result = extractDeltaContent(payload);
    assert.strictEqual(result.text, 'Ollama chunk');
  });

  it('falls back cleanly to raw string when JSON is not present', () => {
    const result = extractDeltaContent('plain text stream chunk');
    assert.strictEqual(result.text, 'plain text stream chunk');
  });
});

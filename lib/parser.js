import { EventEmitter } from 'node:events';

/**
 * WHATWG compliant Server-Sent Events (SSE) Stream Parser
 * Parses raw text chunks into discrete, typed SSE events.
 */
export class SSEParser extends EventEmitter {
  constructor() {
    super();
    this.buffer = '';
    this.currentEvent = {
      event: 'message',
      data: [],
      id: null,
      retry: null
    };
  }

  /**
   * Feed raw text chunk from network stream
   * @param {string} chunk 
   */
  feed(chunk) {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r\n|\r|\n/);
    // Keep the last incomplete fragment in buffer
    this.buffer = lines.pop() || '';

    for (const line of lines) {
      this.parseLine(line);
    }
  }

  /**
   * Parse a single line according to SSE specification
   * @param {string} line 
   */
  parseLine(line) {
    // Empty line triggers dispatch of accumulated event
    if (line.trim() === '') {
      this.dispatchEvent();
      return;
    }

    // Comment line (: ping / keepalive)
    if (line.startsWith(':')) {
      const comment = line.slice(1).trim();
      this.emit('comment', comment);
      return;
    }

    let field = line;
    let value = '';
    const colonIdx = line.indexOf(':');

    if (colonIdx !== -1) {
      field = line.slice(0, colonIdx);
      value = line.slice(colonIdx + 1);
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
    }

    switch (field) {
      case 'event':
        this.currentEvent.event = value;
        break;
      case 'data':
        this.currentEvent.data.push(value);
        break;
      case 'id':
        this.currentEvent.id = value;
        break;
      case 'retry': {
        const retryVal = parseInt(value, 10);
        if (!isNaN(retryVal)) {
          this.currentEvent.retry = retryVal;
        }
        break;
      }
      default:
        // Ignore unrecognized fields per spec
        break;
    }
  }

  /**
   * Dispatches the accumulated event and resets accumulator
   */
  dispatchEvent() {
    if (this.currentEvent.data.length === 0) {
      return;
    }

    const payload = this.currentEvent.data.join('\n');
    const eventObj = {
      event: this.currentEvent.event || 'message',
      data: payload,
      id: this.currentEvent.id,
      retry: this.currentEvent.retry,
      raw: `event: ${this.currentEvent.event}\ndata: ${payload}\n\n`
    };

    this.emit('event', eventObj);

    // Reset current event accumulator
    this.currentEvent = {
      event: 'message',
      data: [],
      id: this.currentEvent.id, // ID persists per spec until changed
      retry: null
    };
  }

  /**
   * Finalize parser and flush any remaining buffer
   */
  end() {
    if (this.buffer.trim().length > 0) {
      this.parseLine(this.buffer);
      this.buffer = '';
    }
    this.dispatchEvent();
    this.emit('end');
  }
}

/**
 * Extracts human-readable text / delta content from common LLM streaming formats
 * @param {string} dataString 
 * @returns {{ text: string, isDone: boolean, metadata: object|null }}
 */
export function extractDeltaContent(dataString) {
  if (dataString.trim() === '[DONE]') {
    return { text: '', isDone: true, metadata: null };
  }

  try {
    const json = JSON.parse(dataString);

    // OpenAI format
    if (json.choices && Array.isArray(json.choices) && json.choices.length > 0) {
      const choice = json.choices[0];
      const delta = choice.delta;
      const text = delta?.content || delta?.reasoning_content || '';
      const isDone = choice.finish_reason !== null && choice.finish_reason !== undefined;
      return { text, isDone, metadata: json };
    }

    // Anthropic format
    if (json.type === 'content_block_delta' && json.delta?.text) {
      return { text: json.delta.text, isDone: false, metadata: json };
    }
    if (json.type === 'message_stop') {
      return { text: '', isDone: true, metadata: json };
    }

    // Ollama format
    if (typeof json.response === 'string') {
      return { text: json.response, isDone: Boolean(json.done), metadata: json };
    }
    if (json.message && typeof json.message.content === 'string') {
      return { text: json.message.content, isDone: Boolean(json.done), metadata: json };
    }

    // Generic JSON with 'text' or 'content'
    if (typeof json.content === 'string') {
      return { text: json.content, isDone: false, metadata: json };
    }
    if (typeof json.text === 'string') {
      return { text: json.text, isDone: false, metadata: json };
    }

    return { text: dataString, isDone: false, metadata: json };
  } catch {
    // Raw plain text SSE data
    return { text: dataString, isDone: false, metadata: null };
  }
}

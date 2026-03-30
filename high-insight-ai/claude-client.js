/**
 * high-insight-ai/claude-client.js
 * Streaming calls to Claude Haiku via the Anthropic Messages API.
 */

import { Logger } from '../high-insight-logger.js';

const log = new Logger('claude');

export class ClaudeClient {
  constructor(apiKey) {
    this._apiKey = apiKey;
    this._abortController = null;
  }

  /**
   * Stream an insight from Claude Haiku.
   * @param {string} transcriptContext - The assembled transcript to analyze.
   * @param {string} systemPrompt - The system prompt controlling AI behavior.
   * @param {function} onToken - Called with each streamed text token.
   * @param {function} onDone - Called when the stream completes.
   */
  async streamInsight(transcriptContext, systemPrompt, onToken, onDone) {
    this._abortController = new AbortController();
    log.info('streamInsight called', { contextLength: transcriptContext.length });

    const endFetch = log.time('claude-api-request');

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': this._apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 256,
        stream: true,
        system: systemPrompt,
        messages: [{ role: 'user', content: transcriptContext }],
      }),
      signal: this._abortController.signal,
    });

    if (!response.ok) {
      const errText = await response.text();
      log.error('API error', { status: response.status, body: errText });
      throw new Error(`Claude API ${response.status}: ${errText}`);
    }

    log.info('API response received, reading stream');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let accumulated = '';
    let tokenCount = 0;
    let firstTokenLogged = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        accumulated += decoder.decode(value, { stream: true });
        const lines = accumulated.split('\n');
        accumulated = lines.pop();

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const jsonStr = line.slice(6);
          if (jsonStr === '[DONE]') continue;

          try {
            const event = JSON.parse(jsonStr);
            if (event.type === 'content_block_delta' && event.delta?.text) {
              if (!firstTokenLogged) {
                endFetch({ firstToken: true });
                firstTokenLogged = true;
              }
              tokenCount++;
              onToken(event.delta.text);
            } else if (event.type === 'message_stop') {
              log.debug('message_stop received');
            } else if (event.type === 'error') {
              log.error('stream error event', event.error);
            }
          } catch (e) {
            log.debug('skipped malformed SSE line', { line: line.substring(0, 80) });
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    log.info('stream complete', { tokenCount });
    onDone();
  }

  /**
   * Cancel the current in-flight stream.
   */
  abort() {
    if (this._abortController) {
      log.debug('aborting in-flight request');
      this._abortController.abort();
      this._abortController = null;
    }
  }
}

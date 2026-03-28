/**
 * high-insight-ai/claude-client.js
 * Streaming calls to Claude Haiku via the Anthropic Messages API.
 */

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

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': this._apiKey,
        'anthropic-version': '2023-06-01',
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
      throw new Error(`Claude API ${response.status}: ${errText}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let accumulated = '';
    let fullText = '';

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
              fullText += event.delta.text;
              onToken(event.delta.text);
            }
          } catch (e) {
            // Skip malformed JSON lines
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    // Suppress [silent] and [listening] responses
    const trimmed = fullText.trim();
    if (trimmed === '[silent]' || trimmed === '[listening]') {
      // Do not emit — already streamed tokens, but caller can check
    }

    onDone();
  }

  /**
   * Cancel the current in-flight stream.
   */
  abort() {
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
  }
}

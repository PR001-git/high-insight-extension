/**
 * high-insight-transcriber/deepgram-client.js
 * Streaming STT via native WebSocket (no SDK — the @deepgram/sdk uses Node.js
 * WebSocket internals that break in Chrome MV3 service workers).
 *
 * Public API: connect() / sendAudio() / onTranscript() / disconnect()
 */

import { Logger } from '../high-insight-logger.js';

const log = new Logger('deepgram');

const DEEPGRAM_WS_URL = 'wss://api.deepgram.com/v1/listen';
const KEEPALIVE_INTERVAL_MS = 3000;

export class DeepgramClient {
  constructor(apiKey) {
    this._apiKey = apiKey;
    this._ws = null;
    this._transcriptCallback = null;
    this._closeCallback = null;
    this._keepAliveTimer = null;
    this._manualClose = false;
  }

  /**
   * Open a streaming WebSocket connection to Deepgram Nova-2.
   * @returns {Promise<void>} Resolves when the socket is open.
   */
  connect() {
    return new Promise((resolve, reject) => {
      this._manualClose = false;

      const params = new URLSearchParams({
        model: 'nova-2',
        encoding: 'linear16',
        sample_rate: '16000',
        channels: '1',
        interim_results: 'true',
        endpointing: '500',
        utterance_end_ms: '1500',
      });

      const url = `${DEEPGRAM_WS_URL}?${params.toString()}`;
      log.info('connecting to Deepgram', { url: DEEPGRAM_WS_URL });

      this._ws = new WebSocket(url, ['token', this._apiKey]);

      this._ws.binaryType = 'arraybuffer';

      let resolved = false;

      this._ws.onopen = () => {
        resolved = true;
        log.info('WebSocket connected');
        this._startKeepAlive();
        resolve();
      };

      this._ws.onerror = (event) => {
        log.error('WebSocket error', event);
        if (!resolved) {
          resolved = true;
          reject(new Error('Deepgram WebSocket connection failed'));
        }
      };

      this._ws.onclose = (event) => {
        this._stopKeepAlive();
        log.info('WebSocket closed', { code: event.code, reason: event.reason });

        if (this._closeCallback) {
          this._closeCallback({
            code: event.code,
            reason: event.reason,
            wasManualClose: this._manualClose,
          });
        }

        this._manualClose = false;
        this._ws = null;
      };

      this._ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          log.debug('message received', { type: data.type });

          if (data.type === 'Results') {
            const alt = data.channel?.alternatives?.[0];
            if (alt?.transcript) {
              const result = {
                text: alt.transcript,
                isFinal: data.is_final === true,
                confidence: alt.confidence || 0,
              };
              log.debug('transcript', result);
              if (this._transcriptCallback) {
                this._transcriptCallback(result);
              }
            }
          } else if (data.type === 'Metadata') {
            log.info('Deepgram metadata', {
              request_id: data.request_id,
              model: data.model_info?.name,
            });
          } else if (data.type === 'UtteranceEnd') {
            log.debug('utterance end detected');
          }
        } catch (err) {
          log.error('failed to parse Deepgram message', err);
        }
      };
    });
  }

  /**
   * Send raw audio data to Deepgram.
   * Accepts Int16Array, ArrayBuffer, or any buffer-like data.
   * @param {ArrayBuffer|Int16Array} audioData
   */
  sendAudio(audioData) {
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
      log.warn('sendAudio called but WebSocket not open');
      return;
    }

    const buffer = audioData instanceof ArrayBuffer
      ? audioData
      : audioData.buffer || audioData;

    this._ws.send(buffer);
  }

  /**
   * Register a callback for transcript events.
   * @param {function} callback - Called with { text, isFinal, confidence }
   */
  onTranscript(callback) {
    this._transcriptCallback = callback;
  }

  /**
   * Register a callback for WebSocket close events.
   * @param {function} callback - Called with { code, reason, wasManualClose }
   */
  onClose(callback) {
    this._closeCallback = callback;
  }

  _startKeepAlive() {
    this._stopKeepAlive();
    this._keepAliveTimer = setInterval(() => {
      if (!this._ws || this._ws.readyState !== WebSocket.OPEN) return;
      try {
        this._ws.send(JSON.stringify({ type: 'KeepAlive' }));
      } catch (err) {
        log.warn('failed to send keepalive', { error: err?.message || String(err) });
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  _stopKeepAlive() {
    if (this._keepAliveTimer) {
      clearInterval(this._keepAliveTimer);
      this._keepAliveTimer = null;
    }
  }

  /**
   * Close the WebSocket connection cleanly.
   */
  disconnect() {
    if (this._ws) {
      this._manualClose = true;
      this._stopKeepAlive();
      log.info('disconnecting');
      // Send empty byte to signal end-of-stream, then close
      try {
        this._ws.send(new Uint8Array(0));
      } catch (_) {
        // Ignore if already closing
      }
      this._ws.close();
      this._ws = null;
    }
  }
}

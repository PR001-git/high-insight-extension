/**
 * high-insight-transcriber/transcript-buffer.js
 * Rolling context window with utterance detection.
 */

import { Logger } from '../high-insight-logger.js';

const log = new Logger('buffer');

export class TranscriptBuffer {
  /**
   * @param {object} options
   * @param {number} options.maxChars - Max characters in the rolling window (default 4000).
   * @param {number} options.silenceMs - Silence gap to trigger utterance event (default 1500).
   */
  constructor({ maxChars = 4000, silenceMs = 1500 } = {}) {
    this._maxChars = maxChars;
    this._silenceMs = silenceMs;
    this._buffer = '';
    this._utteranceCallback = null;
    this._silenceTimer = null;
    this._pendingText = '';
    log.info('initialized', { maxChars, silenceMs });
  }

  /**
   * Add a transcript segment.
   * @param {string} text
   * @param {boolean} isFinal
   */
  addSegment(text, isFinal) {
    if (!text) return;

    if (isFinal) {
      this._buffer += (this._buffer ? ' ' : '') + text;
      this._pendingText = '';
      this._trimBuffer();
      this._startSilenceTimer();
      log.debug('final segment added', { bufferLength: this._buffer.length });
    } else {
      this._pendingText = text;
    }
  }

  /**
   * Get the current context window (final segments only).
   * @returns {string}
   */
  getContext() {
    return this._buffer;
  }

  /**
   * Register callback fired when a complete utterance is detected.
   * @param {function} callback - Called with the full context string.
   */
  onUtterance(callback) {
    this._utteranceCallback = callback;
  }

  /**
   * Clear the buffer and cancel pending timers.
   */
  reset() {
    log.info('reset', { previousLength: this._buffer.length });
    this._buffer = '';
    this._pendingText = '';
    this._clearSilenceTimer();
  }

  _trimBuffer() {
    if (this._buffer.length > this._maxChars) {
      const excess = this._buffer.length - this._maxChars;
      const spaceIdx = this._buffer.indexOf(' ', excess);
      this._buffer = spaceIdx !== -1
        ? this._buffer.slice(spaceIdx + 1)
        : this._buffer.slice(excess);
      log.debug('buffer trimmed', { newLength: this._buffer.length });
    }
  }

  _startSilenceTimer() {
    this._clearSilenceTimer();
    this._silenceTimer = setTimeout(() => {
      if (this._utteranceCallback && this._buffer) {
        log.info('silence detected, firing utterance callback', { bufferLength: this._buffer.length });
        this._utteranceCallback(this._buffer);
      }
    }, this._silenceMs);
  }

  _clearSilenceTimer() {
    if (this._silenceTimer) {
      clearTimeout(this._silenceTimer);
      this._silenceTimer = null;
    }
  }
}

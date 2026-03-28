/**
 * high-insight-transcriber/deepgram-client.js
 * Streaming STT via the official @deepgram/sdk.
 * Same public API as before: connect / sendAudio / onTranscript / disconnect.
 */

import { DeepgramClient as DgSdkClient } from '@deepgram/sdk';

export class DeepgramClient {
  constructor(apiKey) {
    this._apiKey = apiKey;
    this._socket = null;
    this._transcriptCallback = null;
  }

  /**
   * Open a streaming connection to Deepgram Nova-2.
   * @returns {Promise<void>} Resolves when the socket is open.
   */
  async connect() {
    const dg = new DgSdkClient({ apiKey: this._apiKey });

    this._socket = await dg.listen.v1.createConnection({
      model: 'nova-2',
      encoding: 'linear16',
      sample_rate: 16000,
      channels: 1,
      interim_results: true,
      endpointing: 500,
      utterance_end_ms: 1500,
    });

    this._socket.on('message', (data) => {
      if (!this._transcriptCallback || data.type !== 'Results') return;
      const alt = data.channel?.alternatives?.[0];
      if (!alt?.transcript) return;
      this._transcriptCallback({
        text: alt.transcript,
        isFinal: data.is_final === true,
        confidence: alt.confidence || 0,
      });
    });

    this._socket.on('close', () => {
      this._socket = null;
    });

    this._socket.connect();
    await this._socket.waitForOpen();
  }

  /**
   * Send raw Int16 PCM audio to Deepgram.
   * @param {ArrayBuffer} int16Buffer
   */
  sendAudio(int16Buffer) {
    if (this._socket) {
      this._socket.sendMedia(int16Buffer);
    }
  }

  /**
   * Register a callback for transcript events.
   * @param {function} callback - Called with { text, isFinal, confidence }
   */
  onTranscript(callback) {
    this._transcriptCallback = callback;
  }

  /**
   * Close the connection cleanly.
   */
  disconnect() {
    if (this._socket) {
      this._socket.sendCloseStream();
      this._socket.close();
      this._socket = null;
    }
  }
}

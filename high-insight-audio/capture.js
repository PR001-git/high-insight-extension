/**
 * high-insight-audio/capture.js
 * Captures tab audio via chrome.tabCapture and pipes PCM through AudioWorklet.
 */

/**
 * Start capturing audio from the given tab.
 * @param {number} tabId - The tab to capture audio from.
 * @param {function} onPcmChunk - Callback receiving ArrayBuffer of Int16 PCM data.
 * @returns {Promise<function>} Cleanup function to stop capture.
 */
export async function startCapture(tabId, onPcmChunk) {
  const stream = await new Promise((resolve, reject) => {
    chrome.tabCapture.capture(
      { audio: true, video: false },
      (mediaStream) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!mediaStream) {
          reject(new Error('Failed to capture tab audio'));
          return;
        }
        resolve(mediaStream);
      }
    );
  });

  const audioContext = new AudioContext({ sampleRate: 16000 });
  const source = audioContext.createMediaStreamSource(stream);

  await audioContext.audioWorklet.addModule(
    chrome.runtime.getURL('high-insight-audio/worklet-processor.js')
  );

  const workletNode = new AudioWorkletNode(audioContext, 'hi-pcm-processor');

  workletNode.port.onmessage = (event) => {
    onPcmChunk(event.data);
  };

  source.connect(workletNode);
  // No output connection needed — we only capture, not play back

  return function cleanup() {
    workletNode.port.onmessage = null;
    workletNode.disconnect();
    source.disconnect();
    stream.getTracks().forEach((track) => track.stop());
    audioContext.close();
  };
}

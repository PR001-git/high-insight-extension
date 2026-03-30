/**
 * high-insight-extension — offscreen.js
 * Runs in the offscreen document context, which has access to getUserMedia
 * and the Web Audio API (unlike MV3 service workers).
 *
 * Listens for { target: 'offscreen', action: 'startCapture', streamId }
 * and streams Int16 PCM to the background service worker via the 'hi-pcm' port.
 */

// Logger can't be imported here (not bundled), so we use a local prefix.
const LOG_PREFIX = '[HI:offscreen]';
let _hiDebug = false;
chrome.storage.local.get(['hiDebug'], (r) => { _hiDebug = r?.hiDebug === true; });
chrome.storage.onChanged.addListener((c) => { if (c.hiDebug) _hiDebug = c.hiDebug.newValue === true; });
function hiDebug(...args) { if (_hiDebug) console.debug(LOG_PREFIX, ...args); }

let audioCleanup = null;
let pcmPort = null;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== 'offscreen') return;

  if (message.action === 'ping') {
    sendResponse({ ok: true });
    return;
  }

  console.info(LOG_PREFIX, 'message received', message.action);

  if (message.action === 'startCapture') {
    startCapture(message.streamId);
    sendResponse({ ok: true });
  } else if (message.action === 'stopCapture') {
    stopCapture();
    sendResponse({ ok: true });
  }
});

async function startCapture(streamId) {
  console.info(LOG_PREFIX, 'startCapture called', { streamId: streamId?.substring(0, 20) + '...' });

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    });
    const audioTracks = stream.getAudioTracks();
    console.info(LOG_PREFIX, 'getUserMedia succeeded', {
      tracks: audioTracks.length,
      trackSettings: audioTracks[0]?.getSettings(),
    });

    const audioContext = new AudioContext({ sampleRate: 16000 });
    // Offscreen documents have no user gesture — AudioContext may start suspended.
    if (audioContext.state === 'suspended') {
      console.info(LOG_PREFIX, 'AudioContext suspended, resuming...');
      await audioContext.resume();
    }
    console.info(LOG_PREFIX, 'AudioContext created', {
      sampleRate: audioContext.sampleRate,
      state: audioContext.state,
    });

    const source = audioContext.createMediaStreamSource(stream);

    const workletUrl = chrome.runtime.getURL('high-insight-audio/worklet-processor.js');
    console.info(LOG_PREFIX, 'loading worklet from', workletUrl);
    await audioContext.audioWorklet.addModule(workletUrl);
    console.info(LOG_PREFIX, 'worklet loaded');

    const workletNode = new AudioWorkletNode(audioContext, 'hi-pcm-processor');
    // Keep the worklet in the active render graph without producing audible output.
    const silentGain = audioContext.createGain();
    silentGain.gain.value = 0;

    // Open a long-lived port to stream PCM buffers to the background service worker
    pcmPort = chrome.runtime.connect({ name: 'hi-pcm' });
    console.info(LOG_PREFIX, 'hi-pcm port opened');
    pcmPort.onDisconnect.addListener(() => {
      console.warn(LOG_PREFIX, 'hi-pcm port disconnected');
      pcmPort = null;
    });

    let chunkCount = 0;
    workletNode.port.onmessage = (event) => {
      chunkCount++;
      if (chunkCount <= 3 || chunkCount % 500 === 0) {
        hiDebug(`PCM chunk #${chunkCount}`, {
          byteLength: event.data?.byteLength,
        });
      }
      // Chrome extension ports only support JSON-serializable data.
      // ArrayBuffer would serialize as {} — convert to plain Array of int16 values.
      if (pcmPort) pcmPort.postMessage(Array.from(new Int16Array(event.data)));
    };

    source.connect(workletNode);
    workletNode.connect(silentGain);
    silentGain.connect(audioContext.destination);
    console.info(LOG_PREFIX, 'audio pipeline connected: source → worklet → silent gain → destination');

    audioCleanup = () => {
      console.info(LOG_PREFIX, 'cleaning up audio pipeline', { totalChunks: chunkCount });
      workletNode.port.onmessage = null;
      workletNode.disconnect();
      silentGain.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      audioContext.close();
      if (pcmPort) { pcmPort.disconnect(); pcmPort = null; }
    };
  } catch (err) {
    console.error(LOG_PREFIX, 'audio capture failed', err);
    chrome.runtime.sendMessage({
      action: 'error',
      message: 'Offscreen audio capture failed: ' + err.message,
    });
  }
}

function stopCapture() {
  console.info(LOG_PREFIX, 'stopCapture called');
  if (audioCleanup) {
    audioCleanup();
    audioCleanup = null;
  }
}

console.info(LOG_PREFIX, 'offscreen document loaded');

/**
 * high-insight-extension — background.js (service worker)
 * Orchestrates: audio capture → Deepgram STT → Claude Haiku → content script.
 */

import { DeepgramClient } from './high-insight-transcriber/deepgram-client.js';
import { TranscriptBuffer } from './high-insight-transcriber/transcript-buffer.js';
import { ClaudeClient } from './high-insight-ai/claude-client.js';
import { PromptManager } from './high-insight-ai/prompt-manager.js';
import { Logger } from './high-insight-logger.js';

const log = new Logger('background');

let cleanupCapture = null;
let deepgram = null;
let transcriptBuffer = null;
let claude = null;
let promptManager = null;
let activeTabId = null;
let lastStatus = null;

// Keep-alive port from content script to prevent service worker termination
let keepAlivePort = null;

// Port used to receive raw PCM chunks from the offscreen document
let pcmPort = null;
let pcmStartupTimer = null;
let hasReceivedPcmChunk = false;

const OFFSCREEN_READY_MAX_ATTEMPTS = 60;
const OFFSCREEN_RETRY_DELAY_MS = 100;
const OFFSCREEN_RECREATE_MAX_CYCLES = 3;
const OFFSCREEN_CLOSE_MAX_ATTEMPTS = 20;

function isOffscreenReceiverNotReadyError(message) {
  return message.includes('Receiving end does not exist')
    || message.includes('Could not establish connection')
    || message.includes('The message port closed before a response was received');
}

function isSingleOffscreenDocumentError(message) {
  return message.includes('Only a single offscreen document');
}


async function hasOffscreenDocument() {
  if (typeof chrome.offscreen.hasDocument === 'function') {
    return await chrome.offscreen.hasDocument();
  }

  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });
  return contexts.length > 0;
}

async function createOffscreenDocumentSafe() {
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['USER_MEDIA'],
      justification: 'Tab audio capture for high-insight transcription',
    });
  } catch (err) {
    const msg = err?.message || String(err);
    if (isSingleOffscreenDocumentError(msg)) {
      log.warn('createDocument reported existing offscreen document');
      return;
    }
    throw err;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForOffscreenReceiver(attempts) {
  let lastReceiverError = null;

  for (let i = 0; i < attempts; i++) {
    try {
      const pong = await chrome.runtime.sendMessage({ target: 'offscreen', action: 'ping' });
      if (pong?.ok) return true;
    } catch (err) {
      const msg = err?.message || String(err);
      if (!isOffscreenReceiverNotReadyError(msg)) throw err;
      lastReceiverError = msg;
    }
    await sleep(OFFSCREEN_RETRY_DELAY_MS);
  }

  if (lastReceiverError) {
    log.warn('offscreen ping retries exhausted', { attempts, lastError: lastReceiverError });
  }
  return false;
}

async function ensureOffscreenDocument() {
  // The document can exist before its script listener is attached.
  // Retry in recreate cycles to recover from stale/half-closed contexts.
  for (let cycle = 1; cycle <= OFFSCREEN_RECREATE_MAX_CYCLES + 1; cycle++) {
    const exists = await hasOffscreenDocument();

    if (!exists) {
      log.info('creating offscreen document', { cycle });
      await createOffscreenDocumentSafe();
    } else {
      log.info('offscreen document already exists', { cycle });
    }

    if (await waitForOffscreenReceiver(OFFSCREEN_READY_MAX_ATTEMPTS)) {
      return;
    }

    if (cycle <= OFFSCREEN_RECREATE_MAX_CYCLES) {
      log.warn('offscreen ping timed out, recreating document', { cycle });
      await closeOffscreenDocumentIfPresent();
      await sleep(OFFSCREEN_RETRY_DELAY_MS);
    }
  }

  throw new Error('Offscreen document was not ready in time');
}

async function recreateOffscreenDocument() {
  const hasDocument = await hasOffscreenDocument();
  if (hasDocument) {
    log.warn('recreating offscreen document (stale receiver)');
    await closeOffscreenDocumentIfPresent();
    await sleep(OFFSCREEN_RETRY_DELAY_MS);
  }

  await ensureOffscreenDocument();
}

async function sendToOffscreen(message) {
  let recreated = false;

  // Retry because offscreen listener may not be attached on first tick.
  for (let attempt = 1; attempt <= OFFSCREEN_READY_MAX_ATTEMPTS; attempt++) {
    try {
      await chrome.runtime.sendMessage(message);
      return;
    } catch (err) {
      const msg = err?.message || String(err);
      const receiverMissing = isOffscreenReceiverNotReadyError(msg);

      if (!receiverMissing || attempt === OFFSCREEN_READY_MAX_ATTEMPTS) {
        throw err;
      }

      if (!recreated && attempt === 5) {
        recreated = true;
        await recreateOffscreenDocument();
      }

      log.warn('offscreen receiver not ready, retrying', { attempt, error: msg });
      await sleep(OFFSCREEN_RETRY_DELAY_MS);
    }
  }
}

function clearPcmStartupTimer() {
  if (pcmStartupTimer) {
    clearTimeout(pcmStartupTimer);
    pcmStartupTimer = null;
  }
}

async function closeOffscreenDocumentIfPresent() {
  if (!await hasOffscreenDocument()) {
    return true;
  }

  try {
    await chrome.offscreen.closeDocument();
  } catch (err) {
    log.warn('closeDocument failed', { error: err.message });
  }

  for (let attempt = 1; attempt <= OFFSCREEN_CLOSE_MAX_ATTEMPTS; attempt++) {
    if (!await hasOffscreenDocument()) {
      return true;
    }
    await sleep(OFFSCREEN_RETRY_DELAY_MS);
  }

  log.warn('offscreen document still present after close retries');
  return false;
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'hi-keepalive') {
    log.info('keep-alive port connected');
    keepAlivePort = port;
    port.onDisconnect.addListener(() => {
      log.info('keep-alive port disconnected');
      keepAlivePort = null;
    });
  } else if (port.name === 'hi-pcm') {
    log.info('PCM port connected');
    pcmPort = port;
    port.onDisconnect.addListener(() => {
      log.info('PCM port disconnected');
      pcmPort = null;
    });
    port.onMessage.addListener((data) => {
      if (!hasReceivedPcmChunk) {
        hasReceivedPcmChunk = true;
        clearPcmStartupTimer();
        log.info('first PCM chunk received');
      }
      if (deepgram) {
        // Data arrives as a plain Array (JSON-serialized from offscreen).
        // Reconstruct as Int16Array for Deepgram.
        const pcm = new Int16Array(data);
        deepgram.sendAudio(pcm.buffer);
      } else {
        log.warn('PCM data received but Deepgram not initialized');
      }
    });
  } else {
    log.warn('unknown port connected', { name: port.name });
  }
});

/**
 * Send a message to the active tab's content script.
 */
function sendToTab(action, data = {}) {
  if (!activeTabId) return;

  // Deduplicate repeated status messages (e.g. 'transcribing...' on every interim result)
  if (action === 'status') {
    if (data.text === lastStatus) return;
    lastStatus = data.text;
  }

  chrome.tabs.sendMessage(activeTabId, { action, ...data }).catch((err) => {
    log.warn('sendToTab failed', { action, error: err.message });
  });
}

async function stopPipelineAndNotifyStopped(tabId = activeTabId) {
  await stopPipeline();
  if (!tabId) return;

  chrome.tabs.sendMessage(tabId, { action: 'stopped' }).catch((err) => {
    log.warn('failed to send stopped state', { error: err.message });
  });
}

/**
 * Start the full pipeline.
 */
async function startPipeline(tabId, mode) {
  log.info('startPipeline', { tabId, mode });
  activeTabId = tabId;
  hasReceivedPcmChunk = false;
  clearPcmStartupTimer();

  // Load API keys
  const { deepgramKey, anthropicKey } = await chrome.storage.local.get([
    'deepgramKey',
    'anthropicKey',
  ]);

  if (!deepgramKey || !anthropicKey) {
    log.error('API keys not configured');
    sendToTab('error', { message: 'API keys not configured. Open extension settings.' });
    await stopPipeline();
    return;
  }
  log.info('API keys loaded');

  // Initialize prompt manager
  promptManager = new PromptManager();
  promptManager.setMode(mode || 'default');
  log.info('prompt mode set', { mode: mode || 'default' });

  // Initialize Claude client
  claude = new ClaudeClient(anthropicKey);

  // Initialize transcript buffer
  transcriptBuffer = new TranscriptBuffer();
  transcriptBuffer.onUtterance(async (context) => {
    log.info('utterance detected, requesting insight', { contextLength: context.length });
    sendToTab('status', { text: 'thinking...' });

    // Abort any in-flight request and clear previous insight
    claude.abort();
    sendToTab('clearInsight');

    try {
      const endPromptLoad = log.time('prompt-load');
      const systemPrompt = await promptManager.getSystemPrompt();
      endPromptLoad();

      let fullResponse = '';
      let tokensSent = false;

      const endInsight = log.time('claude-insight');
      await claude.streamInsight(
        context,
        systemPrompt,
        (token) => {
          fullResponse += token;
          // Buffer early tokens to detect suppressed [silent]/[listening] responses.
          // Once the response exceeds marker length, skip the check entirely.
          if (fullResponse.length <= 15) {
            const trimmedSoFar = fullResponse.trim();
            if (trimmedSoFar === '[silen' || trimmedSoFar === '[listen'
                || trimmedSoFar.startsWith('[silent') || trimmedSoFar.startsWith('[listening')) {
              return;
            }
          }
          sendToTab('token', { text: token });
          tokensSent = true;
        },
        () => {
          const trimmed = fullResponse.trim();
          endInsight({ responseLength: fullResponse.length, suppressed: trimmed === '[silent]' || trimmed === '[listening]' });

          if (trimmed === '[silent]' || trimmed === '[listening]') {
            log.debug('response suppressed', { response: trimmed });
            if (tokensSent) sendToTab('clearInsight');
          }
          sendToTab('done');
          sendToTab('status', { text: 'listening...' });
        }
      );
    } catch (err) {
      if (err.name !== 'AbortError') {
        log.error('Claude insight error', err);
        sendToTab('error', { message: err.message });
      } else {
        log.debug('Claude request aborted (new utterance incoming)');
      }
    }
  });

  // Initialize Deepgram
  try {
    deepgram = new DeepgramClient(deepgramKey);
    deepgram.onTranscript(({ text, isFinal }) => {
      log.debug('transcript', { text: text.substring(0, 50), isFinal });
      transcriptBuffer.addSegment(text, isFinal);
      if (isFinal) {
        sendToTab('transcript', { text });
      }
      sendToTab('status', { text: 'transcribing...' });
    });

    deepgram.onClose(({ code, reason, wasManualClose }) => {
      if (wasManualClose) return;

      log.error('Deepgram connection closed unexpectedly', { code, reason });
      sendToTab('error', {
        message: reason
          ? `Deepgram disconnected (${code}): ${reason}`
          : `Deepgram disconnected (${code}).`,
      });

      const stoppedTabId = activeTabId;
      void stopPipelineAndNotifyStopped(stoppedTabId);
    });
  } catch (err) {
    log.error('Deepgram initialization failed', err);
    sendToTab('error', { message: 'Deepgram initialization failed: ' + err.message });
    await stopPipeline();
    return;
  }


  try {
    const endDgConnect = log.time('deepgram-connect');
    await deepgram.connect();
    endDgConnect();
  } catch (err) {
    log.error('Deepgram connection failed', err);
    sendToTab('error', { message: 'Deepgram connection failed: ' + err.message });
    await stopPipeline();
    return;
  }

  // Obtain a stream ID and delegate actual capture to the offscreen document.
  try {
    const endStreamId = log.time('getMediaStreamId');
    const streamId = await new Promise((resolve, reject) => {
      chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(id);
        }
      });
    });
    endStreamId();
    log.info('stream ID obtained', { streamId: streamId.substring(0, 20) + '...' });

    await ensureOffscreenDocument();

    // Tell the offscreen document to start capturing with this stream ID.
    await sendToOffscreen({ target: 'offscreen', action: 'startCapture', streamId });
    log.info('startCapture message sent to offscreen');

    // Fail fast if we never receive PCM. This prevents hanging on "listening..."
    // when offscreen capture fails silently.
    pcmStartupTimer = setTimeout(() => {
      if (!hasReceivedPcmChunk) {
        log.error('PCM startup timeout: no audio chunks received from offscreen');
        sendToTab('error', {
          message: 'No audio captured. Ensure the tab is playing audio and restart capture.',
        });

        const stoppedTabId = activeTabId;
        void stopPipelineAndNotifyStopped(stoppedTabId);
      }
    }, 5000);

    // Cleanup: ask offscreen document to stop capture and close it.
    cleanupCapture = async () => {
      log.info('cleaning up capture');
      try {
        await sendToOffscreen({ target: 'offscreen', action: 'stopCapture' });
      } catch (err) {
        log.warn('failed to send stopCapture to offscreen', { error: err.message });
      }
      await closeOffscreenDocumentIfPresent();
    };
  } catch (err) {
    log.error('audio capture failed', err);
    sendToTab('error', { message: 'Audio capture failed: ' + err.message });
    await stopPipeline();
    return;
  }

  sendToTab('status', { text: 'listening...' });
  log.info('pipeline started successfully');
}

/**
 * Stop the full pipeline and clean up.
 */
async function stopPipeline() {
  log.info('stopping pipeline');
  clearPcmStartupTimer();
  hasReceivedPcmChunk = false;
  if (claude) {
    claude.abort();
    claude = null;
  }
  if (transcriptBuffer) {
    transcriptBuffer.reset();
    transcriptBuffer = null;
  }
  if (deepgram) {
    deepgram.disconnect();
    deepgram = null;
  }
  if (cleanupCapture) {
    const cleanup = cleanupCapture;
    cleanupCapture = null;
    await cleanup();
  }
  if (pcmPort) {
    pcmPort.disconnect();
    pcmPort = null;
  }
  promptManager = null;
  activeTabId = null;
  lastStatus = null;
  log.info('pipeline stopped');
}

// Toggle pipeline when the extension action icon is clicked
chrome.action.onClicked.addListener(async (tab) => {
  log.info('action icon clicked', { tabId: tab.id, isRunning: !!activeTabId });
  if (activeTabId) {
    const stoppedTabId = activeTabId;
    await stopPipelineAndNotifyStopped(stoppedTabId);
  } else {
    const { mode } = await chrome.storage.local.get(['mode']);
    await startPipeline(tab.id, mode || 'default');
  }
});

// Message router
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Ignore messages intended for the offscreen document
  if (message.target === 'offscreen') return;

  log.debug('message received', { action: message.action, from: sender.tab?.id || 'extension' });

  switch (message.action) {
    case 'start':
      startPipeline(message.tabId || sender.tab?.id, message.mode)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          log.error('startPipeline failed', err);
          sendResponse({ ok: false, error: err.message });
        });
      return true; // async response

    case 'stop':
      stopPipeline()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          log.error('stopPipeline failed', err);
          sendResponse({ ok: false, error: err.message });
        });
      return true; // async response

    case 'setMode':
      if (promptManager) {
        promptManager.setMode(message.mode);
        log.info('mode changed', { mode: message.mode });
      }
      sendResponse({ ok: true });
      break;

    case 'error':
      // Forward errors from offscreen document to the active tab
      log.error('error from offscreen', { message: message.message });
      sendToTab('error', { message: message.message });
      break;
  }
});

log.info('service worker loaded');

/**
 * high-insight-extension — background.js (service worker)
 * Orchestrates: audio capture → Deepgram STT → Claude Haiku → content script.
 */

import { startCapture } from './high-insight-audio/capture.js';
import { DeepgramClient } from './high-insight-transcriber/deepgram-client.js';
import { TranscriptBuffer } from './high-insight-transcriber/transcript-buffer.js';
import { ClaudeClient } from './high-insight-ai/claude-client.js';
import { PromptManager } from './high-insight-ai/prompt-manager.js';

let cleanupCapture = null;
let deepgram = null;
let transcriptBuffer = null;
let claude = null;
let promptManager = null;
let activeTabId = null;

// Keep-alive port from content script to prevent service worker termination
let keepAlivePort = null;

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'hi-keepalive') {
    keepAlivePort = port;
    port.onDisconnect.addListener(() => {
      keepAlivePort = null;
    });
  }
});

/**
 * Send a message to the active tab's content script.
 */
function sendToTab(action, data = {}) {
  if (activeTabId) {
    chrome.tabs.sendMessage(activeTabId, { action, ...data });
  }
}

/**
 * Start the full pipeline.
 */
async function startPipeline(tabId, mode) {
  activeTabId = tabId;

  // Load API keys
  const { deepgramKey, anthropicKey } = await chrome.storage.local.get([
    'deepgramKey',
    'anthropicKey',
  ]);

  if (!deepgramKey || !anthropicKey) {
    sendToTab('error', { message: 'API keys not configured. Open extension settings.' });
    return;
  }

  // Initialize prompt manager
  promptManager = new PromptManager();
  promptManager.setMode(mode || 'default');

  // Initialize Claude client
  claude = new ClaudeClient(anthropicKey);

  // Initialize transcript buffer
  transcriptBuffer = new TranscriptBuffer();
  transcriptBuffer.onUtterance(async (context) => {
    sendToTab('status', { text: 'thinking...' });

    // Abort any in-flight request
    claude.abort();

    try {
      const systemPrompt = await promptManager.getSystemPrompt();
      let fullResponse = '';
      let tokensSent = false;

      await claude.streamInsight(
        context,
        systemPrompt,
        (token) => {
          fullResponse += token;
          // Buffer tokens — only emit if not a suppressed response
          const trimmedSoFar = fullResponse.trim();
          if (trimmedSoFar === '[silen' || trimmedSoFar === '[listen'
              || trimmedSoFar.startsWith('[silent') || trimmedSoFar.startsWith('[listening')) {
            return; // Hold back tokens that look like suppressed responses
          }
          sendToTab('token', { text: token });
          tokensSent = true;
        },
        () => {
          const trimmed = fullResponse.trim();
          if (trimmed === '[silent]' || trimmed === '[listening]') {
            if (tokensSent) sendToTab('clearInsight');
          }
          sendToTab('done');
          sendToTab('status', { text: 'listening...' });
        }
      );
    } catch (err) {
      if (err.name !== 'AbortError') {
        sendToTab('error', { message: err.message });
      }
    }
  });

  // Initialize Deepgram
  deepgram = new DeepgramClient(deepgramKey);
  deepgram.onTranscript(({ text, isFinal }) => {
    transcriptBuffer.addSegment(text, isFinal);
    if (isFinal) {
      sendToTab('transcript', { text });
    }
    sendToTab('status', { text: 'transcribing...' });
  });

  try {
    await deepgram.connect();
  } catch (err) {
    sendToTab('error', { message: 'Deepgram connection failed: ' + err.message });
    return;
  }

  // Start audio capture
  try {
    cleanupCapture = await startCapture(tabId, (pcmBuffer) => {
      deepgram.sendAudio(pcmBuffer);
    });
  } catch (err) {
    sendToTab('error', { message: 'Audio capture failed: ' + err.message });
    deepgram.disconnect();
    return;
  }

  sendToTab('status', { text: 'listening...' });
}

/**
 * Stop the full pipeline and clean up.
 */
function stopPipeline() {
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
    cleanupCapture();
    cleanupCapture = null;
  }
  promptManager = null;
  activeTabId = null;
}

// Message router
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.action) {
    case 'start':
      startPipeline(message.tabId || sender.tab?.id, message.mode)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true; // async response

    case 'stop':
      stopPipeline();
      sendResponse({ ok: true });
      break;

    case 'setMode':
      if (promptManager) {
        promptManager.setMode(message.mode);
      }
      sendResponse({ ok: true });
      break;
  }
});

console.log('high-insight-extension loaded');

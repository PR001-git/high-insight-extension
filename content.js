/**
 * high-insight-extension — content.js
 * Mounts the sidebar overlay and relays messages from the background service worker.
 * Sidebar class is loaded via manifest content_scripts before this file.
 */

const HI_LOG = '[HI:content]';
let _hiDebug = false;
chrome.storage.local.get(['hiDebug'], (r) => { _hiDebug = r?.hiDebug === true; });
chrome.storage.onChanged.addListener((c) => { if (c.hiDebug) _hiDebug = c.hiDebug.newValue === true; });
function hiDebug(...args) {
  if (_hiDebug) console.log(HI_LOG, ...args);
}
const sidebar = new Sidebar();
let isRunning = false;

// Keep-alive connection to prevent service worker termination
let keepAlivePort = null;

function connectKeepAlive() {
  console.info(HI_LOG, 'connecting keep-alive port');
  keepAlivePort = chrome.runtime.connect({ name: 'hi-keepalive' });
  keepAlivePort.onDisconnect.addListener(() => {
    console.warn(HI_LOG, 'keep-alive port disconnected');
    if (isRunning) {
      console.info(HI_LOG, 'reconnecting keep-alive (pipeline still active)');
      setTimeout(connectKeepAlive, 1000);
    }
  });
}

// Mount sidebar when content script loads
sidebar.mount().then(() => {
  console.info(HI_LOG, 'sidebar mounted');
}).catch((err) => {
  console.error(HI_LOG, 'sidebar mount failed', err);
});

// Listen for messages from background.js
chrome.runtime.onMessage.addListener((message) => {
  hiDebug('message received', { action: message.action });

  switch (message.action) {
    case 'transcript':
      hiDebug('transcript', { text: message.text?.substring(0, 40) });
      sidebar.appendTranscript(message.text);
      break;

    case 'token':
      sidebar.streamToken(message.text);
      break;

    case 'done':
      sidebar.setStatus('listening...');
      break;

    case 'clearInsight':
      sidebar.clearInsight();
      break;

    case 'status':
      hiDebug('status update', { text: message.text });
      sidebar.setStatus(message.text);
      break;

    case 'error':
      console.error(HI_LOG, 'error from background', { message: message.message });
      sidebar.setStatus('error: ' + message.message);
      break;

    case 'stopped':
      console.info(HI_LOG, 'pipeline stopped by background');
      isRunning = false;
      sidebar.setStatus('stopped');
      break;
  }
});

// Toggle sidebar and start/stop pipeline with Ctrl+Shift+H
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key === 'H') {
    e.preventDefault();
    sidebar.toggle();

    if (!isRunning) {
      // Start the pipeline
      console.info(HI_LOG, 'starting pipeline via keyboard shortcut');
      isRunning = true;
      connectKeepAlive();

      chrome.storage.local.get(['mode'], (result) => {
        chrome.runtime.sendMessage({
          action: 'start',
          tabId: null, // Background will use sender.tab.id
          mode: result.mode || 'default',
        });
      });

      sidebar.setStatus('starting...');
    } else {
      // Stop the pipeline
      console.info(HI_LOG, 'stopping pipeline via keyboard shortcut');
      isRunning = false;
      if (keepAlivePort) {
        keepAlivePort.disconnect();
        keepAlivePort = null;
      }
      chrome.runtime.sendMessage({ action: 'stop' });
      sidebar.setStatus('stopped');
    }
  }
});

console.info(HI_LOG, 'content script loaded');

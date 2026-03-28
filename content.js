/**
 * high-insight-extension — content.js
 * Mounts the sidebar overlay and relays messages from the background service worker.
 * Sidebar class is loaded via manifest content_scripts before this file.
 */

const sidebar = new Sidebar();
let isRunning = false;

// Keep-alive connection to prevent service worker termination
let keepAlivePort = null;

function connectKeepAlive() {
  keepAlivePort = chrome.runtime.connect({ name: 'hi-keepalive' });
  keepAlivePort.onDisconnect.addListener(() => {
    if (isRunning) {
      // Reconnect if pipeline is still active
      setTimeout(connectKeepAlive, 1000);
    }
  });
}

// Mount sidebar when content script loads
sidebar.mount();

// Listen for messages from background.js
chrome.runtime.onMessage.addListener((message) => {
  switch (message.action) {
    case 'transcript':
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
      sidebar.setStatus(message.text);
      break;

    case 'error':
      sidebar.setStatus('error: ' + message.message);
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

console.log('content script loaded');

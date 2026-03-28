/**
 * settings/settings.js
 * Manages API key storage via chrome.storage.local.
 */

const deepgramKeyInput = document.getElementById('deepgramKey');
const anthropicKeyInput = document.getElementById('anthropicKey');
const modeSelect = document.getElementById('mode');
const saveBtn = document.getElementById('saveBtn');
const statusEl = document.getElementById('status');

// Load saved settings on page open
chrome.storage.local.get(['deepgramKey', 'anthropicKey', 'mode'], (result) => {
  if (result.deepgramKey) deepgramKeyInput.value = result.deepgramKey;
  if (result.anthropicKey) anthropicKeyInput.value = result.anthropicKey;
  if (result.mode) modeSelect.value = result.mode;
});

saveBtn.addEventListener('click', () => {
  const deepgramKey = deepgramKeyInput.value.trim();
  const anthropicKey = anthropicKeyInput.value.trim();
  const mode = modeSelect.value;

  if (!deepgramKey || !anthropicKey) {
    statusEl.textContent = 'Both API keys are required.';
    statusEl.style.color = '#e05555';
    return;
  }

  chrome.storage.local.set({ deepgramKey, anthropicKey, mode }, () => {
    statusEl.textContent = 'Saved!';
    statusEl.style.color = '#5b8def';
    setTimeout(() => { statusEl.textContent = ''; }, 2000);
  });
});

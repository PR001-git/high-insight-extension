/**
 * high-insight-ui/sidebar.js
 * Manages the sidebar overlay injected into the page.
 */

// Exposed as global for content script (MV3 content scripts cannot use ES modules)
// eslint-disable-next-line no-unused-vars
class Sidebar {
  constructor() {
    this._container = null;
    this._sidebarEl = null;
    this._transcriptEl = null;
    this._insightEl = null;
    this._statusEl = null;
    this._toggleBtn = null;
    this._modeBadge = null;
    this._mounted = false;
  }

  /**
   * Inject the sidebar HTML and CSS into the page.
   */
  async mount() {
    if (this._mounted) return;

    // Inject CSS
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL('high-insight-ui/sidebar.css');
    document.head.appendChild(link);

    // Fetch and inject HTML
    const htmlUrl = chrome.runtime.getURL('high-insight-ui/sidebar.html');
    const response = await fetch(htmlUrl);
    const html = await response.text();

    this._container = document.createElement('div');
    this._container.id = 'hi-container';
    this._container.innerHTML = html;
    document.body.appendChild(this._container);

    // Cache element references
    this._sidebarEl = document.getElementById('hi-sidebar');
    this._transcriptEl = document.getElementById('hi-transcript');
    this._insightEl = document.getElementById('hi-insight');
    this._statusEl = document.getElementById('hi-status');
    this._modeBadge = document.getElementById('hi-mode-badge');
    this._toggleBtn = document.getElementById('hi-toggle-btn');

    // Event listeners
    document.getElementById('hi-close-btn').addEventListener('click', () => this.toggle());
    this._toggleBtn.addEventListener('click', () => this.toggle());

    this._mounted = true;
  }

  /**
   * Remove the sidebar from the page.
   */
  unmount() {
    if (this._container) {
      this._container.remove();
      this._container = null;
    }
    this._mounted = false;
  }

  /**
   * Update the status bar text.
   * @param {string} status
   */
  setStatus(status) {
    if (this._statusEl) this._statusEl.textContent = status;
  }

  /**
   * Set the mode badge text.
   * @param {string} mode
   */
  setMode(mode) {
    if (this._modeBadge) this._modeBadge.textContent = mode;
  }

  /**
   * Append text to the transcript area and auto-scroll.
   * @param {string} text
   */
  appendTranscript(text) {
    if (!this._transcriptEl) return;
    this._transcriptEl.textContent += (this._transcriptEl.textContent ? ' ' : '') + text;
    this._transcriptEl.scrollTop = this._transcriptEl.scrollHeight;
  }

  /**
   * Append a streaming token to the insight area.
   * @param {string} token
   */
  streamToken(token) {
    if (!this._insightEl) return;
    this._insightEl.textContent += token;
    this._insightEl.scrollTop = this._insightEl.scrollHeight;
  }

  /**
   * Clear the insight area for the next response.
   */
  clearInsight() {
    if (this._insightEl) this._insightEl.textContent = '';
  }

  /**
   * Toggle sidebar visibility.
   */
  toggle() {
    if (this._sidebarEl) {
      this._sidebarEl.classList.toggle('hi-hidden');
    }
  }
}

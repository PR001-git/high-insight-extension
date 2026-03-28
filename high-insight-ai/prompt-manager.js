/**
 * high-insight-ai/prompt-manager.js
 * Loads and caches system prompts from the prompts/ directory.
 */

const MODE_FILES = {
  default: 'prompts/system.md',
  interview: 'prompts/interview-mode.md',
  meeting: 'prompts/meeting-mode.md',
};

export class PromptManager {
  constructor() {
    this._cache = {};
    this._activeMode = 'default';
  }

  /**
   * Load a prompt file by name.
   * @param {string} name - One of: 'default', 'interview', 'meeting'
   * @returns {Promise<string>} The prompt text.
   */
  async loadPrompt(name) {
    if (this._cache[name]) return this._cache[name];

    const file = MODE_FILES[name];
    if (!file) throw new Error(`Unknown prompt mode: ${name}`);

    const url = chrome.runtime.getURL(file);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to load prompt: ${file}`);

    const text = await response.text();
    this._cache[name] = text;
    return text;
  }

  /**
   * Switch the active system prompt mode.
   * @param {string} modeName - One of: 'default', 'interview', 'meeting'
   */
  setMode(modeName) {
    if (!MODE_FILES[modeName]) throw new Error(`Unknown mode: ${modeName}`);
    this._activeMode = modeName;
  }

  /**
   * Get the currently active system prompt string.
   * @returns {Promise<string>}
   */
  async getSystemPrompt() {
    return this.loadPrompt(this._activeMode);
  }
}

/**
 * high-insight-ai/prompt-manager.js
 * Loads and caches system prompts from the prompts/ directory.
 */

import { Logger } from '../high-insight-logger.js';

const log = new Logger('prompt');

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
    if (this._cache[name]) {
      log.debug('prompt loaded from cache', { name });
      return this._cache[name];
    }

    const file = MODE_FILES[name];
    if (!file) throw new Error(`Unknown prompt mode: ${name}`);

    const url = chrome.runtime.getURL(file);
    log.info('loading prompt', { name, url });

    const response = await fetch(url);
    if (!response.ok) {
      log.error('failed to load prompt', { name, status: response.status });
      throw new Error(`Failed to load prompt: ${file}`);
    }

    const text = await response.text();
    this._cache[name] = text;
    log.info('prompt loaded', { name, length: text.length });
    return text;
  }

  /**
   * Switch the active system prompt mode.
   * @param {string} modeName - One of: 'default', 'interview', 'meeting'
   */
  setMode(modeName) {
    if (!MODE_FILES[modeName]) throw new Error(`Unknown mode: ${modeName}`);
    log.info('mode set', { mode: modeName });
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

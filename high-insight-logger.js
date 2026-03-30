/**
 * high-insight-logger.js
 * Centralized logging and debug system for the extension.
 *
 * Debug mode is controlled via chrome.storage.local key "hiDebug" (boolean).
 * When enabled, all log levels (including DEBUG) are output. When disabled, INFO/WARN/ERROR are shown.
 *
 * Usage:
 *   import { Logger } from './high-insight-logger.js';
 *   const log = new Logger('background');
 *   log.info('pipeline started', { tabId: 42 });
 *   log.error('connection failed', err);
 */

const LOG_LEVELS = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

const _noop = () => {};
let _debugEnabled = false;

// Try to load debug flag from storage (async, best-effort)
try {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    chrome.storage.local.get(['hiDebug'], (result) => {
      _debugEnabled = result?.hiDebug === true;
    });
    // Listen for runtime changes
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.hiDebug) {
        _debugEnabled = changes.hiDebug.newValue === true;
      }
    });
  }
} catch (_) {
  // Not in extension context (e.g. worklet) — debug stays off
}

export class Logger {
  /**
   * @param {string} module - Module name (e.g. 'background', 'offscreen', 'deepgram')
   */
  constructor(module) {
    this._module = module;
    this._prefix = `[HI:${module}]`;
  }

  /** Always logged */
  error(msg, ...args) {
    console.error(this._prefix, msg, ...args);
  }

  /** Always logged */
  warn(msg, ...args) {
    console.warn(this._prefix, msg, ...args);
  }

  /** Always logged — key pipeline events should always be visible */
  info(msg, ...args) {
    console.info(this._prefix, msg, ...args);
  }

  /** Logged only when debug mode is on — for verbose/trace-level output */
  debug(msg, ...args) {
    if (_debugEnabled) {
      console.debug(this._prefix, msg, ...args);
    }
  }

  /**
   * Log a timed operation. Returns a function to call when done.
   * When debug is off, returns a no-op to avoid unnecessary allocations.
   * @param {string} label
   * @returns {function} Call with optional result data to log duration.
   */
  time(label) {
    if (!_debugEnabled) return _noop;
    const start = performance.now();
    this.debug(`⏱ ${label} — started`);
    return (result) => {
      const ms = (performance.now() - start).toFixed(1);
      this.info(`⏱ ${label} — ${ms}ms`, result !== undefined ? result : '');
    };
  }
}

/**
 * Enable or disable debug mode at runtime.
 * Can be called from the devtools console:
 *   chrome.storage.local.set({ hiDebug: true })
 */
export function setDebugMode(enabled) {
  _debugEnabled = enabled;
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    chrome.storage.local.set({ hiDebug: enabled });
  }
}

export function isDebugEnabled() {
  return _debugEnabled;
}

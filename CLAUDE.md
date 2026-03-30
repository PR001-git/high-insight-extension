# high-insight-extension

Chrome MV3 browser extension that captures live tab audio, transcribes it in real time via Deepgram Nova-2, and streams contextual AI insights from Claude Haiku into a sidebar overlay. Target end-to-end latency: under 600ms.

## Architecture

```
Browser Tab → chrome.tabCapture.getMediaStreamId() → background.js (service worker)
  → offscreen.js (getUserMedia + AudioWorklet) → Int16 PCM via 'hi-pcm' port
  → background.js → Deepgram WebSocket (native, no SDK) → transcript
  → TranscriptBuffer (silence detection) → ClaudeClient (streaming SSE)
  → content.js → Sidebar overlay
```

## MV3 Constraints

- **No AudioContext in service workers** — all audio capture runs in `offscreen.js`
- **No `chrome.tabCapture.capture()`** — only `getMediaStreamId()` is available
- **Service worker termination** — prevented by `hi-keepalive` port from content script
- **Deepgram uses native WebSocket** — the `@deepgram/sdk` npm package is Node.js-only and breaks in service workers. Use the raw WebSocket API with `wss://api.deepgram.com/v1/listen` and protocol-based auth (`['token', apiKey]`)

## Build

```bash
npm run build          # esbuild → background.bundle.js
npm run build:watch    # watch mode
```

The manifest points to `background.bundle.js` (the esbuild output), not `background.js` directly. Always rebuild after changing `background.js` or any module it imports. Load the extension as unpacked from this directory in `chrome://extensions`.

## Key Files

| File | Role |
|---|---|
| `background.js` | Service worker orchestrator (bundled by esbuild) |
| `offscreen.js` | Audio capture (getUserMedia + AudioWorklet) — NOT bundled |
| `content.js` | Sidebar mount, message relay, keep-alive — NOT bundled |
| `high-insight-logger.js` | Centralized logging, debug mode via `chrome.storage.local` |
| `high-insight-transcriber/deepgram-client.js` | Native WebSocket to Deepgram | always consult https://developers.deepgram.com/docs/stt/getting-started
| `high-insight-transcriber/transcript-buffer.js` | Rolling context window + utterance detection |
| `high-insight-ai/claude-client.js` | Streaming Claude Haiku via SSE |
| `high-insight-ai/prompt-manager.js` | Prompt loading and mode switching |
| `high-insight-ui/sidebar.js` | Sidebar overlay (global class, no ES modules) |
| `high-insight-audio/worklet-processor.js` | AudioWorklet: Float32 → Int16 PCM |

## Debug Mode

Enable via Settings page checkbox or devtools console:
```js
chrome.storage.local.set({ hiDebug: true })
```

All modules use `[HI:<module>]` prefixed logging. When debug is off, only WARN and ERROR are shown. When on, INFO and DEBUG levels are also output.

## Rules

- Never hardcode API keys — always load from `chrome.storage.local`
- All CSS classes prefixed with `hi-` to avoid page conflicts
- No React or frameworks — vanilla JS only
- `offscreen.js` and `content.js` are NOT bundled (they run in separate contexts)
- Only `background.js` and its imports go through esbuild
- The `@deepgram/sdk` npm package must NOT be used in the extension — use native WebSocket
- Claude API calls require the `anthropic-dangerous-direct-browser-access` header for browser-side requests

## Testing

```bash
npm run test:latency   # Node.js integration test (requires .env.local with API keys)
```

Manual browser test: load extension → open a tab with audio → Ctrl+Shift+H → verify transcript and insights appear in sidebar.

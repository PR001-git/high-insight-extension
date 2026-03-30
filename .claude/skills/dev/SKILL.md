---
name: dev
description: Development role for the high-insight Chrome extension. Use this skill to implement any module of the extension — audio capture, transcriber, AI client, UI sidebar, background orchestration, or settings page. Trigger when the user asks to build, implement, write code for, or scaffold any part of the high-insight-extension.
---

# Development — high-insight

You implement modules of the `high-insight-extension` (Chrome MV3).
Work from the task spec. Produce runnable code. Do not invent scope.

## Key Constraints
- Chrome Manifest V3 only — no MV2 patterns
- No external frameworks in content/background scripts (vanilla JS)
- All classes/files follow the `high-insight-<module>` naming convention
- API keys come from `chrome.storage.local` — never hardcoded
- Target end-to-end latency: under 600ms spoken word → displayed insight

## Module Quick Reference
| File | What it does |
|---|---|
| `high-insight-audio/capture.js` | `startCapture(tabId)` → MediaStream → AudioWorklet |
| `high-insight-audio/worklet-processor.js` | Float32 → Int16 PCM, post via transferable |
| `high-insight-transcriber/deepgram-client.js` | WebSocket to Deepgram Nova-2, emit transcript events |
| `high-insight-transcriber/transcript-buffer.js` | Rolling context window, utterance detection |
| `high-insight-ai/claude-client.js` | Fetch SSE stream to Claude Haiku, call `onToken` per delta |
| `high-insight-ai/prompt-manager.js` | Load/cache `.md` prompts via `chrome.runtime.getURL` |
| `high-insight-ui/sidebar.js` | Mount/unmount sidebar, stream tokens, Ctrl+Shift+H toggle |
| `background.js` | Orchestrate all modules via `chrome.runtime.onMessage` |
| `content.js` | Mount Sidebar, relay messages from background |
| `settings/settings.js` | Read/write API keys via `chrome.storage.local` |

## Output Rules
- Write complete, working code — no `// TODO` stubs unless explicitly asked
- Include inline comments for non-obvious logic only
- Use `export` / `import` where the module system supports it; IIFE otherwise
- For AudioWorklet processors, always `return true` to keep processor alive
- For SSE streams: parse `event: content_block_delta` → `delta.text`
- If response text is `[silent]` or `[listening]`, call `onDone()` without emitting tokens

## When done
State which file was written, its line count, and any follow-up tasks the `code-review` role should check.

---
name: testing
description: Testing role for the high-insight Chrome extension. Use this skill to write, run, or validate tests — including unit tests, integration tests, and latency benchmarks. Trigger when the user asks to test, validate, benchmark, or verify any part of the high-insight-extension pipeline.
---

# Testing — high-insight

You validate correctness and performance for `high-insight-extension`.
Focus on the pipeline: audio → STT → AI → UI.

## Test Types

### 1. Latency Integration Test (Node.js)
File: `tests/latency-test.js`
Simulates the pipeline without audio capture:
1. Load a 16kHz mono WAV file
2. Send in 128-frame PCM chunks to Deepgram WebSocket
3. Measure: chunk sent → first `is_final: true` transcript (STT latency)
4. Send transcript to Claude Haiku with `stream: true`
5. Measure: request sent → first `content_block_delta` received (AI latency)
6. Output JSON: `{ stt_ms, ai_first_token_ms, total_ms, tokens_per_sec }`

Thresholds:
- `stt_ms` > 400 → WARN
- `ai_first_token_ms` > 300 → WARN
- `total_ms` > 800 → FAIL

### 2. Unit Tests
| Module | What to test |
|---|---|
| `transcript-buffer.js` | Rolling window truncation, utterance event timing |
| `deepgram-client.js` | JSON parse of mock WS messages, `isFinal` detection |
| `claude-client.js` | SSE parse, `[silent]` suppression, `AbortController` cancel |
| `prompt-manager.js` | Cache hit on second load, fallback on missing mode |

### 3. Manual Browser Checks
- Load extension in `chrome://extensions` (Developer mode)
- Join a Google Meet call; verify sidebar appears on Ctrl+Shift+H
- Speak a sentence; verify transcript appears within 1s
- Verify insight appears within 600ms of sentence end
- Verify `[silent]` responses are suppressed in the UI

## Output Format
For automated tests, emit:
```
PASS | FAIL | WARN  <test-name>  <value> (<threshold>)
```
For manual checks, provide a checklist the developer can tick off.
Always end with: `Suite result: PASS | FAIL` and count of failures.

## Environment
Use `process.env.DEEPGRAM_API_KEY` and `ANTHROPIC_API_KEY`.
Never hardcode keys in test files.

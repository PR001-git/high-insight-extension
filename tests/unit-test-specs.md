# Unit Test Specifications — high-insight-extension

## transcript-buffer.js

### Test: Rolling window truncation
- Create buffer with `maxChars: 50`
- Add segments totaling 80 chars
- Assert `getContext().length <= 50`
- Assert truncation happens at word boundary (no broken words)

### Test: Utterance event fires on silence
- Create buffer with `silenceMs: 100`
- Add a final segment
- Wait 150ms
- Assert utterance callback was called with full context

### Test: Utterance event does NOT fire for interim segments
- Add only interim segments (isFinal: false)
- Wait for silence timeout
- Assert utterance callback was NOT called

### Test: Reset clears buffer and cancels timer
- Add segments, call `reset()`
- Assert `getContext()` returns empty string
- Assert no utterance event fires after silence timeout

---

## deepgram-client.js

### Test: Parses final transcript from Deepgram JSON
- Mock WebSocket message: `{"channel":{"alternatives":[{"transcript":"hello","confidence":0.98}]},"is_final":true}`
- Assert callback receives `{ text: "hello", isFinal: true, confidence: 0.98 }`

### Test: Parses interim transcript
- Mock message with `is_final: false`
- Assert callback receives `{ isFinal: false }`

### Test: Ignores empty transcripts
- Mock message with empty `transcript: ""`
- Assert callback is NOT called

### Test: Handles non-JSON messages gracefully
- Send a non-JSON string
- Assert no error thrown, callback not called

---

## claude-client.js

### Test: Parses SSE content_block_delta events
- Mock fetch response with SSE stream containing `data: {"type":"content_block_delta","delta":{"text":"Hello"}}`
- Assert `onToken` called with "Hello"
- Assert `onDone` called after stream ends

### Test: [silent] response suppression
- Mock stream that produces `[silent]`
- Assert `onDone` is called
- Verify the calling code can detect and suppress

### Test: AbortController cancels in-flight request
- Start a stream, immediately call `abort()`
- Assert fetch was aborted (AbortError)

### Test: Handles API errors
- Mock fetch returning 429 status
- Assert error is thrown with status code

---

## prompt-manager.js

### Test: Loads and caches prompt
- Mock `chrome.runtime.getURL` and `fetch`
- Call `loadPrompt('default')` twice
- Assert fetch called only once (cache hit on second)

### Test: Throws on unknown mode
- Call `setMode('unknown')`
- Assert error thrown: "Unknown mode: unknown"

### Test: getSystemPrompt returns active mode's prompt
- Set mode to 'interview'
- Call `getSystemPrompt()`
- Assert returned text matches interview-mode.md content

---

## Manual Browser Checklist

- [ ] Load extension in `chrome://extensions` (Developer mode, unpacked)
- [ ] Open extension settings, enter Deepgram + Anthropic API keys, save
- [ ] Navigate to Google Meet / Zoom / any audio page
- [ ] Press Ctrl+Shift+H — sidebar should slide in from right
- [ ] Speak a sentence — transcript should appear within 1s
- [ ] After sentence ends (~1.5s silence), insight should appear within 600ms
- [ ] Verify `[silent]` / `[listening]` responses are NOT displayed in sidebar
- [ ] Press Ctrl+Shift+H again — sidebar should hide, pipeline should stop
- [ ] Click the floating "HI" pill button — sidebar toggles
- [ ] Switch mode in settings to "Interview" — verify mode badge updates
- [ ] Check chrome://extensions for errors — should be clean

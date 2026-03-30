# high-insight-extension — Product Design & Claude Code Prompts

## Executive Summary

A Chrome browser extension that captures live tab audio, transcribes it in real time via Deepgram,
and streams contextual AI insights from Claude Haiku into a non-intrusive sidebar overlay.
Target end-to-end latency: **under 600ms** from spoken word to displayed insight.

---

## MV3 Constraints

Chrome Manifest V3 service workers impose hard limits that shape the architecture:

- **No AudioContext or AudioWorklet** — service workers cannot process audio. All audio capture and PCM extraction must happen in an offscreen document or content script.
- **No `chrome.tabCapture.capture()`** — this API is unavailable in service workers. Only `chrome.tabCapture.getMediaStreamId()` is available, which returns a stream ID that can be handed to another context.
- **Service worker termination** — MV3 service workers terminate after ~30 seconds of inactivity. A keep-alive strategy is required to hold the pipeline open during silent periods. The implementation uses a named `chrome.runtime.connect()` port from the content script (`hi-keepalive`) to prevent termination.
- **Audio capture in offscreen document** — the stream ID from `getMediaStreamId()` is passed to an offscreen document (`offscreen.js`), which calls `navigator.mediaDevices.getUserMedia` with `chromeMediaSource: 'tab'`, sets up the `AudioContext` + `AudioWorklet`, and streams PCM back to the background via a named port (`hi-pcm`).

---

## Architecture Overview

```
Browser Tab (Meet/Zoom/Teams)
        |
        | chrome.tabCapture.getMediaStreamId()
        v
background.js               (MV3 service worker — orchestration only)
        |
        | streamId passed via chrome.runtime.sendMessage
        v
offscreen.js                (Offscreen document — getUserMedia + AudioWorklet)
        |
        | Int16 PCM chunks via chrome.runtime port "hi-pcm"
        v
background.js               (receives PCM, forwards to Deepgram)
        |
        | Raw PCM chunks via WebSocket
        v
Deepgram Nova-2             (External — Streaming STT, ~300ms)
        |
        | Live partial + final transcripts
        v
high-insight-transcriber    (Buffer, sentence detection, context window)
        |
        | Assembled prompt + transcript context
        v
high-insight-ai             (Claude Haiku via Anthropic API, streaming)
        |
        | Streamed insight tokens via chrome.tabs.sendMessage
        v
high-insight-ui             (Extension sidebar overlay, live render)

content.js ──── "hi-keepalive" port ────► background.js  (prevents service worker termination)
```

---

## Module Breakdown

### 1. high-insight-audio
**Responsibility:** Provide the `AudioWorkletProcessor` that extracts PCM from the captured audio stream.
**Key APIs:** `AudioWorkletProcessor`, Web Audio API
**Note:** The worklet processor (`worklet-processor.js`) runs inside the offscreen document's `AudioContext`. It does NOT run in `background.js`. Audio capture and AudioContext setup live in `offscreen.js`.
**Output:** Raw PCM Int16 chunks posted via `this.port.postMessage()` (transferable)

### 2. offscreen document (offscreen.html + offscreen.js)
**Responsibility:** Handle all audio capture. This is the only context in MV3 where `getUserMedia` and `AudioContext` are available alongside the tab capture stream ID.
**Key APIs:** `navigator.mediaDevices.getUserMedia` with `chromeMediaSource: 'tab'`, `AudioContext`, `AudioWorkletNode`
**Flow:**
- Receives stream ID from `background.js` via `chrome.runtime.onMessage`
- Calls `getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } })`
- Creates `AudioContext` at 16kHz, loads `high-insight-audio/worklet-processor.js`
- Forwards PCM chunks from the worklet to `background.js` via a named port (`hi-pcm`)

### 3. high-insight-transcriber
**Responsibility:** Manage the Deepgram WebSocket connection, buffer transcript chunks,
detect sentence boundaries, and assemble context windows for the AI layer.
**Key logic:**
- Accumulate `is_final: true` transcript segments
- Detect silence gaps (>1.5s) as natural input boundaries
- Maintain a rolling context window (last ~60 seconds of transcript)
- Emit a "ready" event when a meaningful utterance is complete

### 4. high-insight-ai
**Responsibility:** Send assembled transcript context to Claude Haiku with the system prompt,
stream the response token-by-token back to the UI.
**Key decisions:**
- Model: `claude-haiku-4-5-20251001` (lowest latency, lowest cost)
- Streaming: Yes (`stream: true`) — first token visible in ~200ms
- System prompt: Loaded from `high-insight-prompt` (see below)
- Context strategy: Last N utterances + a summary of prior conversation
- Token suppression: `[silent]` and `[listening]` responses are suppressed. Early partial tokens are buffered in `background.js` to avoid displaying a prefix like `[silen` before the full sentinel is confirmed.

### 5. high-insight-ui
**Responsibility:** Render the sidebar overlay inside the active tab.
**Key features:**
- Injected as a content script overlay (fixed sidebar, right edge)
- Live streaming of AI tokens as they arrive
- Live transcript display (dim) + AI insight (highlighted)
- Keyboard shortcut to toggle visibility (Ctrl+Shift+H)
- Zero-dependency vanilla JS + CSS (no React — keep it lightweight)

### 6. high-insight-prompt
**Responsibility:** The predefined system prompt that governs AI behavior.
**Location:** `prompts/system.md` (loaded at runtime, swappable per use case)

---

## Tech Stack Decisions

| Layer | Technology | Rationale |
|---|---|---|
| Audio Capture | chrome.tabCapture.getMediaStreamId + AudioWorklet in offscreen doc | Only MV3-compatible approach; service workers cannot use AudioContext |
| STT | Deepgram Nova-2 (streaming WebSocket) | ~300ms latency, $0.0059/min, most accurate |
| AI Inference | Claude Haiku (Anthropic API, streaming) | Fastest Anthropic model, excellent cost/quality |
| UI | Vanilla JS + CSS (no framework) | Smallest bundle, fastest load, no overhead |
| Backend | None (direct API calls from background.js) | Reduces latency hops; API keys stored in extension storage |
| Manifest | Chrome MV3 | Required for new Chrome extensions |
| Build | esbuild | Bundles ES module imports for the service worker |

---

## Latency Budget

| Stage | Target |
|---|---|
| Audio capture → Deepgram | ~50ms (local) |
| Deepgram STT processing | ~250ms |
| Transcript assembly | ~50ms |
| Claude Haiku first token | ~200ms |
| UI render of first token | ~10ms |
| **Total end-to-end** | **~560ms** |

---

## File Structure

```
high-insight-extension/
├── manifest.json
├── background.js                        # Service worker: orchestration, Deepgram, Claude
├── background.bundle.js                 # Built output (esbuild) — loaded by manifest
├── content.js                           # Mounts sidebar, relays messages, keep-alive port
├── offscreen.html                       # Offscreen document shell (audio capture context)
├── offscreen.js                         # getUserMedia + AudioWorklet + PCM → hi-pcm port
│
├── high-insight-audio/
│   └── worklet-processor.js             # AudioWorkletProcessor (Float32 → Int16 PCM)
│
├── high-insight-transcriber/
│   ├── deepgram-client.js               # WebSocket connection to Deepgram
│   └── transcript-buffer.js             # Sentence detection + context window
│
├── high-insight-ai/
│   ├── claude-client.js                 # Streaming calls to Claude Haiku
│   └── prompt-manager.js               # Loads and manages system prompts
│
├── high-insight-ui/
│   ├── sidebar.html                     # Sidebar markup
│   ├── sidebar.js                       # Live streaming render logic
│   └── sidebar.css                      # Overlay styles (non-intrusive)
│
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
│
├── prompts/
│   ├── system.md                        # Default system prompt
│   ├── interview-mode.md                # Technical interview persona
│   └── meeting-mode.md                 # Meeting assistant persona
│
└── settings/
    ├── settings.html
    └── settings.js
```

---

## Build Step

The background service worker uses ES module imports. These must be bundled before loading the extension in Chrome.

```bash
# One-time build
npm run build

# Watch mode (auto-rebuild on file changes)
npm run build:watch
```

The build uses `esbuild` and outputs `background.bundle.js`. The manifest points to this bundle, not `background.js` directly. Always run the build after modifying `background.js` or any module it imports. Load the extension from the project root as an unpacked extension in `chrome://extensions`.

---

## System Prompt Design (high-insight-prompt)

### Default (system.md)
```
You are a real-time AI assistant embedded in a browser extension.
You listen to live conversations and provide concise, high-value insights.

Rules:
- Be extremely concise. Max 2-3 sentences per response unless asked.
- Only respond when the user speaks or asks something directly relevant.
- Never repeat what was just said. Add value, not echo.
- If the conversation does not require a response, reply with: [silent]
- Prioritize speed over completeness.
```

### Interview Mode (interview-mode.md)
```
You are a silent technical interview coach.
You observe the conversation and provide real-time hints, talking points, or corrections.

Rules:
- When a technical question is asked, immediately suggest a structured answer approach.
- Flag if the candidate is going off-track.
- Suggest relevant concepts, patterns, or examples they may have forgotten.
- Keep responses to bullet points. Max 3 bullets.
- Do not explain what you are doing. Just provide the insight.
- If no action needed, respond with: [listening]
```

### Meeting Mode (meeting-mode.md)
```
You are a silent meeting assistant.
You track action items, decisions, and open questions in real time.

Rules:
- Surface action items as they emerge: "Action: [who] will [what]"
- Flag unanswered questions: "Open: [question]"
- Note decisions made: "Decided: [what]"
- Stay silent otherwise. Respond with: [listening]
```

---

## Claude Code Prompts

Use these prompts sequentially in a Claude Code session to build each module.

---

### PROMPT 1 — Project Scaffold

```
Create a Chrome Manifest V3 browser extension project called "high-insight-extension".

Requirements:
- manifest.json with:
  - name: "high-insight-extension"
  - version: "0.1.0"
  - manifest_version: 3
  - permissions: ["tabCapture", "storage", "activeTab", "scripting", "offscreen", "tabs"]
  - host_permissions: ["<all_urls>"]
  - background service_worker: "background.bundle.js" (the esbuild output — not background.js directly)
  - content_scripts injecting content.js into all URLs
  - action: default_title only, no popup
  - options_page: "settings/settings.html"
  - web_accessible_resources: sidebar.html, sidebar.css, worklet-processor.js, offscreen.html, prompts/*.md
- background.js: empty service worker with a console.log("high-insight-extension loaded")
- content.js: empty with a console.log("content script loaded")
- offscreen.html: minimal HTML shell with <script src="offscreen.js"></script>
- offscreen.js: empty with a console.log("offscreen document loaded")
- Create the folder structure:
  high-insight-audio/
  high-insight-transcriber/
  high-insight-ai/
  high-insight-ui/
  prompts/
  settings/
  icons/
- Add system.md, interview-mode.md, meeting-mode.md in prompts/ with the content provided in the design doc
- Add a package.json with esbuild as a dev dependency and a build script:
  "build": "esbuild background.js --bundle --outfile=background.bundle.js --format=esm --platform=browser"
```

---

### PROMPT 2 — Audio Capture (Offscreen Document)

```
Build the audio capture layer for a Chrome MV3 extension.

IMPORTANT: MV3 service workers cannot use AudioContext or chrome.tabCapture.capture().
Audio capture must run in an offscreen document using getUserMedia with chromeMediaSource: 'tab'.

File: offscreen.js

Requirements:
- Listen for chrome.runtime.onMessage where message.target === 'offscreen'
- On action 'startCapture' (receives streamId):
  1. Call navigator.mediaDevices.getUserMedia({
       audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
       video: false
     })
  2. Create AudioContext at 16000 Hz sample rate
  3. Create MediaStreamSource from the stream
  4. Load AudioWorklet from chrome.runtime.getURL('high-insight-audio/worklet-processor.js')
  5. Create AudioWorkletNode with processor name 'hi-pcm-processor'
  6. Connect: source → workletNode (no audio output needed)
  7. Open a long-lived port: chrome.runtime.connect({ name: 'hi-pcm' })
  8. Forward PCM chunks: workletNode.port.onmessage = (e) => pcmPort.postMessage(e.data)
  9. Store a cleanup function that: stops tracks, closes AudioContext, disconnects port
- On action 'stopCapture': run the cleanup function
- On any error: send chrome.runtime.sendMessage({ action: 'error', message: ... })

File: high-insight-audio/worklet-processor.js

Requirements:
- Implement an AudioWorkletProcessor named "hi-pcm-processor"
- In process(), collect the input channel data (Float32Array from inputs[0][0])
- Convert Float32 to Int16 PCM (multiply by 32767, clamp to [-32768, 32767], round)
- Post the Int16Array buffer via this.port.postMessage(int16Buffer, [int16Buffer.buffer])
  (use transferable to avoid copying)
- Keep the processor alive by returning true

Performance notes:
- 128-frame chunks at 16kHz = ~8ms per chunk
- Transferable objects avoid memory copies on postMessage
```

---

### PROMPT 3 — high-insight-transcriber (Deepgram WebSocket)

```
Build the high-insight-transcriber module for a Chrome MV3 extension.

File: high-insight-transcriber/deepgram-client.js

Requirements:
- Export a class DeepgramClient with:
  - constructor(apiKey): stores API key
  - connect(): opens WebSocket to wss://api.deepgram.com/v1/listen with params:
      model=nova-2, encoding=linear16, sample_rate=16000, channels=1,
      interim_results=true, endpointing=500, utterance_end_ms=1500
    - Authorization header: "Token <apiKey>"
  - sendAudio(int16Buffer): sends binary audio data to the WebSocket
  - onTranscript(callback): registers callback called with { text, isFinal, confidence }
  - disconnect(): closes the WebSocket cleanly
  - Internal: parse incoming JSON messages, emit partial and final transcript events

File: high-insight-transcriber/transcript-buffer.js

Requirements:
- Export a class TranscriptBuffer with:
  - constructor(options): accepts { maxChars: 4000, silenceMs: 1500 }
  - addSegment(text, isFinal): appends text segments
  - getContext(): returns the last N characters of assembled transcript
  - onUtterance(callback): fires when a final segment is received after silence
  - reset(): clears the buffer
- The buffer should maintain a rolling window (discard oldest when maxChars exceeded)
- Emit utterance events only on isFinal segments to avoid noise
```

---

### PROMPT 4 — high-insight-ai (Claude Haiku Streaming)

```
Build the high-insight-ai module for a Chrome MV3 extension.

File: high-insight-ai/claude-client.js

Requirements:
- Export a class ClaudeClient with:
  - constructor(apiKey)
  - async streamInsight(transcriptContext, systemPrompt, onToken, onDone):
    - Makes a fetch() POST to https://api.anthropic.com/v1/messages
    - Headers: x-api-key, anthropic-version: "2023-06-01", content-type: application/json
    - Body: { model: "claude-haiku-4-5-20251001", max_tokens: 256, stream: true,
              system: systemPrompt, messages: [{ role: "user", content: transcriptContext }] }
    - Reads the SSE stream with a ReadableStreamDefaultReader
    - Parses SSE events (event: content_block_delta, delta.text)
    - Calls onToken(tokenText) for each streamed token
    - Calls onDone() when stream ends
    - If response text is "[silent]" or "[listening]", calls onDone() without emitting tokens
  - abort(): cancels the current stream using AbortController

File: high-insight-ai/prompt-manager.js

Requirements:
- Export a class PromptManager with:
  - constructor(): loads available prompts
  - async loadPrompt(name): fetches the .md file from prompts/ using fetch(chrome.runtime.getURL(...))
  - setMode(modeName): switches active system prompt (default | interview | meeting)
  - getSystemPrompt(): returns the currently active system prompt string
  - Prompts are cached after first load
```

---

### PROMPT 5 — high-insight-ui (Sidebar Overlay)

```
Build the high-insight-ui module for a Chrome MV3 extension.

File: high-insight-ui/sidebar.html
- A minimal HTML sidebar structure:
  - A fixed-position div, right edge of viewport, 320px wide, full height
  - Semi-transparent dark background (rgba(15,15,15,0.92))
  - Header: "high-insight" logo + mode badge + close button
  - Transcript area: scrolling div showing the live transcript (dim gray text)
  - Insight area: streaming AI response (bright white text, slightly larger font)
  - Status bar: shows "listening..." | "transcribing..." | "thinking..." states
  - Toggle button: floating pill button (bottom-right) to show/hide sidebar

File: high-insight-ui/sidebar.css
- Inject via content script (no shadow DOM needed)
- All classes prefixed with "hi-" to avoid conflicts
- Smooth slide-in animation
- Fonts: system-ui, no external fonts
- The sidebar must not intercept pointer events outside its bounds

File: high-insight-ui/sidebar.js
- Export a class Sidebar with:
  - mount(): injects sidebar HTML into document.body
  - unmount(): removes the sidebar
  - setStatus(status): updates the status bar text
  - appendTranscript(text): appends text to the transcript area, auto-scrolls
  - streamToken(token): appends a token to the insight area (streaming effect)
  - clearInsight(): clears the insight area for the next response
  - toggle(): shows/hides the sidebar
  - Keyboard shortcut: Ctrl+Shift+H to toggle
```

---

### PROMPT 6 — background.js (Orchestration)

```
Build the background.js service worker that orchestrates all high-insight modules.

File: background.js

Requirements:
- Import modules: DeepgramClient, TranscriptBuffer, ClaudeClient, PromptManager
- Keep-alive: listen for chrome.runtime.onConnect with port name 'hi-keepalive'; hold the reference
  to prevent service worker termination during silent periods
- PCM port: listen for chrome.runtime.onConnect with port name 'hi-pcm';
  on each message, call deepgram.sendAudio(data)
- Listen for chrome.runtime.onMessage events:
  - { action: "start", tabId, mode }: starts the full pipeline
  - { action: "stop" }: stops everything and cleans up
  - { action: "setMode", mode }: switches prompt mode
- On "start":
  1. Load API keys from chrome.storage.local (keys: "deepgramKey", "anthropicKey")
  2. Initialize PromptManager, set mode
  3. Initialize TranscriptBuffer
  4. TranscriptBuffer.onUtterance → ClaudeClient.streamInsight
  5. ClaudeClient onToken → buffer tokens; suppress if response looks like [silent]/[listening]
  6. ClaudeClient onDone → send { action: "done" } to tab; send { action: "clearInsight" } if response was suppressed
  7. Connect DeepgramClient; on transcript → TranscriptBuffer.addSegment, send { action: "transcript" } to tab
  8. Get stream ID: chrome.tabCapture.getMediaStreamId({ targetTabId: tabId })
  9. Create offscreen document if not exists:
     chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Tab audio capture' })
  10. Send { target: 'offscreen', action: 'startCapture', streamId } to offscreen document
- On "stop":
  1. Send { target: 'offscreen', action: 'stopCapture' }
  2. Close offscreen document: chrome.offscreen.closeDocument()
  3. Disconnect Deepgram, abort Claude, reset TranscriptBuffer
- Icon click toggle: chrome.action.onClicked → start pipeline if idle, stop if running
- Error handling: on any error, send { action: "error", message } to tab

File: content.js

Requirements:
- Load Sidebar class (loaded earlier via content_scripts in manifest)
- Mount sidebar on load
- Open keep-alive port: chrome.runtime.connect({ name: 'hi-keepalive' }); reconnect if disconnected while running
- Listen for chrome.runtime.onMessage:
  - "transcript": call sidebar.appendTranscript(text)
  - "token": call sidebar.streamToken(text)
  - "done": call sidebar.setStatus("listening...")
  - "clearInsight": call sidebar.clearInsight()
  - "status": call sidebar.setStatus(text)
  - "error": call sidebar.setStatus("error: " + message)
- Toggle on Ctrl+Shift+H: sidebar.toggle(); send { action: "start" } or { action: "stop" } to background
```

---

### PROMPT 7 — Settings Page & API Key Management

```
Add a settings page to high-insight-extension for API key management.

File: settings/settings.html + settings.js

Requirements:
- Simple HTML form with:
  - Input for Deepgram API key (type password)
  - Input for Anthropic API key (type password)
  - Mode selector: Default | Interview | Meeting
  - Save button
  - Status message ("Saved!" feedback)
- settings.js:
  - On load: populate fields from chrome.storage.local
  - On save: store keys with chrome.storage.local.set({ deepgramKey, anthropicKey, mode })
  - Link from manifest: options_page: "settings/settings.html"
- Add a note in the UI: "Your API keys are stored locally and never sent to any server other than Deepgram and Anthropic."
```

---

### PROMPT 8 — Integration Test & Performance Validation

```
Write a lightweight integration test script for high-insight-extension.

File: tests/latency-test.js (Node.js script, not browser)

Requirements:
- Load API keys from .env.local using dotenv (require('dotenv').config({ path: '.env.local' }))
  .env.local must define: DEEPGRAM_API_KEY and ANTHROPIC_API_KEY
- Simulate the pipeline without the audio capture layer:
  1. Load a sample WAV file — must be 16kHz mono 16-bit PCM
     Convert with: ffmpeg -i input.wav -ar 16000 -ac 1 -sample_fmt s16 tests/sample.wav
  2. Parse the WAV header to extract PCM data
  3. Send the full WAV file to Deepgram's pre-recorded REST API:
     POST https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true
     (Use pre-recorded, NOT the streaming WebSocket — streaming API adds endpointing delays
     when fed file data and produces misleading latency measurements)
  4. Measure time from request sent → full response received (STT latency)
  5. Send transcript to Claude Haiku streaming API
  6. Measure time from request sent → first token received (AI first-token latency)
  7. Log:
     - STT latency (ms)
     - AI first-token latency (ms)
     - Total end-to-end latency (ms)
     - Token throughput (tokens/sec)
- Output a JSON summary: { stt_ms, ai_first_token_ms, total_ms, tokens_per_sec }
- Threshold checks:
  - Warn if stt_ms > 2000
  - Warn if ai_first_token_ms > 1000
  - Fail if total_ms > 3000
- Exit with code 1 on failure
```

---

## Cost Estimate

| Usage | Monthly Cost |
|---|---|
| 8 hours of Deepgram Nova-2 | ~$2.83 |
| 500 Claude Haiku responses (avg 100 tokens output) | ~$0.03 |
| **Total per active user/month** | **~$3** |

---

## Implementation Order

1. PROMPT 1 — Scaffold
2. PROMPT 2 — Audio capture (offscreen document + worklet processor)
3. PROMPT 7 — Settings page (needed before testing API calls)
4. PROMPT 3 — Transcriber (Deepgram WebSocket)
5. PROMPT 4 — AI client (Claude Haiku streaming)
6. PROMPT 5 — UI sidebar
7. PROMPT 6 — Orchestration (wires everything together)
8. PROMPT 8 — Integration test and latency validation

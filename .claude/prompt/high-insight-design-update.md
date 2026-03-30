# Role
You are a technical writer and software architect maintaining the high-insight-extension design document.

# Goal
Update `high-insight-design.md` to fix critical architectural inaccuracies and fill in missing sections identified during design review.

# Context
The design document was reviewed against the actual working implementation. Several critical gaps were found between the design and how the extension actually works in Chrome Manifest V3. All changes must reflect the real implementation in the repo.

# Changes Required

## 1. Add MV3 Constraints Section (before Architecture Overview)
Insert a new section titled `## MV3 Constraints` that explains:
- Service workers (background.js) have no access to `AudioContext`, `MediaStream`, or `AudioWorklet`
- `chrome.tabCapture.capture()` is unavailable in service workers — only `chrome.tabCapture.getMediaStreamId()` is
- MV3 service workers terminate after ~30s of inactivity — a keep-alive port strategy is required
- Audio capture must run in an **offscreen document** (not background.js), using `getUserMedia` with `chromeMediaSource: 'tab'`

## 2. Update Architecture Diagram
Replace the current ASCII diagram. The new diagram must show:
- Background.js calls `getMediaStreamId()` and passes the stream ID to the offscreen document
- `offscreen.js` (offscreen document) handles `getUserMedia` + `AudioWorklet` + PCM extraction
- PCM chunks travel from `offscreen.js` → `background.js` via a named `chrome.runtime.connect()` port (`hi-pcm`)
- A keep-alive port (`hi-keepalive`) flows from `content.js` → `background.js` to prevent service worker termination
- The rest of the pipeline (Deepgram → TranscriptBuffer → ClaudeClient → content script) stays as-is

## 3. Update Module Breakdown
- Rename `high-insight-audio` responsibility: audio capture now runs in `offscreen.js`, NOT in `background.js`
- Add a new module entry: **offscreen document** (`offscreen.html` + `offscreen.js`) — responsible for `getUserMedia`, `AudioContext`, `AudioWorklet`, and streaming PCM back via port
- Add a note to `high-insight-audio/capture.js`: this module provides the `AudioWorkletProcessor` only; the offscreen document wires it up

## 4. Update File Structure
Add the following files to the file structure tree:
```
├── offscreen.html                       # Offscreen document shell (audio capture context)
├── offscreen.js                         # getUserMedia + AudioWorklet + PCM → hi-pcm port
```
Also add `icons/` directory:
```
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## 5. Update manifest.json in PROMPT 1
In the scaffold prompt (PROMPT 1), update the manifest.json requirements:
- Add `"offscreen"` and `"tabs"` to the permissions array
- Add `offscreen.html` to `web_accessible_resources`
- Note that `background.service_worker` should point to `"background.bundle.js"` (the bundled output), not `"background.js"`

## 6. Add Build Step Section
Add a new section `## Build Step` after the File Structure section:

```
The background service worker uses ES module imports. These must be bundled before
loading the extension in Chrome.

Build command:
  npm run build

Watch mode (auto-rebuild on change):
  npm run build:watch

The build uses esbuild and outputs background.bundle.js.
Always run the build after modifying background.js or any imported module.
Load the extension from the project root (not a dist/ folder).
```

## 7. Replace PROMPT 2 — Audio Capture
Replace the current PROMPT 2 entirely. The new prompt must specify:

**File: offscreen.html**
- Minimal HTML shell with `<script src="offscreen.js"></script>`

**File: offscreen.js**
- Listen for `chrome.runtime.onMessage` with `target: 'offscreen'`
- On `action: 'startCapture'`: call `navigator.mediaDevices.getUserMedia` with `chromeMediaSource: 'tab'` and the provided `streamId`
- Create `AudioContext` at 16000 Hz, load `AudioWorklet` from `high-insight-audio/worklet-processor.js`
- Connect: `source → workletNode`
- Open a `chrome.runtime.connect({ name: 'hi-pcm' })` port and forward PCM buffers via `pcmPort.postMessage(event.data)`
- On `action: 'stopCapture'`: stop tracks, close AudioContext, disconnect port
- On error: send `chrome.runtime.sendMessage({ action: 'error', message: ... })`

**File: high-insight-audio/worklet-processor.js** (unchanged from original PROMPT 2):
- AudioWorkletProcessor named `"hi-pcm-processor"`
- Convert Float32 → Int16 PCM, post via `this.port.postMessage()`
- Return `true` to stay alive

**File: background.js additions** (document what background.js must do for audio):
- Use `chrome.tabCapture.getMediaStreamId({ targetTabId: tabId })` to get the stream ID
- Create offscreen document if not exists: `chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Tab audio capture' })`
- Send `{ target: 'offscreen', action: 'startCapture', streamId }` to the offscreen document
- Listen on `chrome.runtime.onConnect` for the `'hi-pcm'` port and pipe audio to Deepgram

## 8. Update PROMPT 6 — Orchestration
Add to the background.js requirements:
- Keep-alive: listen for `chrome.runtime.onConnect` with port name `'hi-keepalive'` and hold the port reference
- PCM port: listen for `chrome.runtime.onConnect` with port name `'hi-pcm'`; on each message, call `deepgram.sendAudio(data)`
- Offscreen document lifecycle: create on start, close on stop using `chrome.offscreen.closeDocument()`
- Icon click trigger: `chrome.action.onClicked` should toggle the pipeline (start if idle, stop if running)

## 9. Fix PROMPT 8 — Integration Test
Update the test requirements:
- Use Deepgram's **pre-recorded REST API** (`POST https://api.deepgram.com/v1/listen`), NOT the streaming WebSocket
- Reason: streaming API adds endpointing delays when fed file data, making it a poor benchmark for STT latency
- Add a note: provide a 16kHz mono 16-bit PCM WAV file. Convert with: `ffmpeg -i input.wav -ar 16000 -ac 1 -sample_fmt s16 tests/sample.wav`
- Load API keys from `.env.local` via `dotenv` (document that `.env.local` must be created with `DEEPGRAM_API_KEY` and `ANTHROPIC_API_KEY`)

# Rules
- Do not change sections that are already accurate (cost estimate, latency budget, tech stack table, prompt designs)
- Preserve all existing markdown formatting conventions
- Each change must reflect the actual implementation — do not invent new approaches
- Keep the document self-contained: a developer with no prior context should be able to follow it and build the extension

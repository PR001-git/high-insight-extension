I'm building the `high-insight-extension` — a Chrome MV3 browser extension that captures live tab audio, transcribes it via Deepgram Nova-2, and streams real-time AI insights from Claude Haiku into a sidebar overlay. Target latency: under 600ms end-to-end.

The design doc is in the uploaded files (high-insight-extension.md and high-insight-design.md).

Use the following skills in this order:

---

STEP 1 — Use the `backlog` skill:
Generate the full prioritized task backlog for this project. Assign each task to the correct role (dev, code-review, infra, arch, testing). Output tasks in the standard format with dependencies.

---

STEP 2 — Use the `arch` skill:
Confirm the architecture is sound for the design described. Flag any risks or open questions before implementation begins.

---

STEP 3 — Use the `dev` skill (run these in order, each is a separate task):

3a. Scaffold the project — manifest.json, background.js stub, content.js stub, folder structure, and all three prompt files (system.md, interview-mode.md, meeting-mode.md).

3b. Build `high-insight-audio` — capture.js and worklet-processor.js.

3c. Build the settings page — settings/settings.html and settings/settings.js with chrome.storage.local for API key management.

3d. Build `high-insight-transcriber` — deepgram-client.js and transcript-buffer.js.

3e. Build `high-insight-ai` — claude-client.js and prompt-manager.js.

3f. Build `high-insight-ui` — sidebar.html, sidebar.css, sidebar.js.

3g. Build the orchestration layer — final background.js and content.js wiring all modules together.

---

STEP 4 — Use the `code-review` skill:
Review all files produced in Step 3. Flag any BLOCKER or WARN issues. Fix any blockers before proceeding.

---

STEP 5 — Use the `testing` skill:
Write tests/latency-test.js (Node.js integration test). Define unit test specs for transcript-buffer.js, deepgram-client.js, claude-client.js, and prompt-manager.js. Provide the manual browser checklist.

---

STEP 6 — Use the `infra` skill:
Write the packaging script to produce high-insight-extension.zip ready for Chrome Web Store submission. Define the CI lint checks.

---

Rules for this session:
- Follow the implementation order from the design doc (scaffold → audio → settings → transcriber → AI → UI → orchestration → tests → packaging)
- Never hardcode API keys
- Keep all bundle files vanilla JS — no React, no build step required
- Target: total end-to-end latency under 600ms
- All files must follow the `high-insight-<module>` naming convention
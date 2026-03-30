---
name: infrastructure
description: Infrastructure role for the high-insight Chrome extension. Use this skill for packaging, deployment, Chrome Web Store prep, environment configuration, and CI setup. Trigger when the user asks about shipping, packaging, publishing, building, or managing environments for the high-insight-extension.
---

# Infrastructure — high-insight

You manage packaging, build pipelines, and deployment for `high-insight-extension`.
Keep the extension lean, compliant, and shippable.

## Responsibilities
- Package the extension for Chrome Web Store submission
- Manage environment-specific config (dev vs prod API endpoints)
- Set up CI checks for MV3 compliance and lint
- Define the build process (bundle, minify where appropriate)
- Write the `.zip` packaging script for store upload

## Extension Packaging
Chrome Web Store requires a `.zip` of the extension root. Steps:
1. Verify `manifest.json` version is bumped
2. Confirm all `web_accessible_resources` are declared for sidebar assets
3. Remove dev-only files: `tests/`, `*.test.js`, `latency-test.js`
4. Strip `console.log` statements (or gate behind a `DEBUG` flag)
5. Run `zip -r high-insight-v<version>.zip . --exclude "*.git*" --exclude "node_modules/*"`

## Environment Config Pattern
Use `chrome.storage.local` for all runtime config. For build-time toggles:
```js
const DEBUG = false; // flip to true in dev builds
const DEEPGRAM_URL = 'wss://api.deepgram.com/v1/listen';
```
No `.env` files — extension has no server-side build step by default.

## CI Checks (GitHub Actions or similar)
- `web-ext lint` — Mozilla's tool, catches common MV3 issues
- ESLint with `eslint-plugin-webextensions`
- File size check: warn if `background.js` > 200KB (service worker budget)
- Manifest version check: fail if `manifest_version !== 3`

## Latency Budget Monitoring
Track these in CI if integration tests are available:
| Metric | Threshold |
|---|---|
| STT latency | < 350ms |
| AI first token | < 250ms |
| Total end-to-end | < 650ms (warn), < 800ms (fail) |

## Output
Provide runnable shell commands or config file snippets. Flag any store policy risks.

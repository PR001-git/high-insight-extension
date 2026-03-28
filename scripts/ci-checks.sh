#!/bin/bash
# high-insight-extension — CI lint and validation checks
# Usage: bash scripts/ci-checks.sh

set -e

FAILURES=0

echo "=== high-insight CI Checks ==="
echo ""

# 1. Manifest version check
echo "1. Checking manifest_version..."
MV=$(node -e "console.log(JSON.parse(require('fs').readFileSync('manifest.json','utf8')).manifest_version)")
if [ "$MV" != "3" ]; then
  echo "   FAIL: manifest_version is $MV, expected 3"
  FAILURES=$((FAILURES + 1))
else
  echo "   PASS: manifest_version = 3"
fi

# 2. No hardcoded API keys
echo "2. Checking for hardcoded API keys..."
KEYS=$(grep -rn "sk-\|dg-\|key-" --include="*.js" --exclude-dir=node_modules --exclude-dir=tests . || true)
if [ -n "$KEYS" ]; then
  echo "   FAIL: Possible hardcoded API keys found:"
  echo "$KEYS"
  FAILURES=$((FAILURES + 1))
else
  echo "   PASS: No hardcoded API keys"
fi

# 3. No eval() or new Function()
echo "3. Checking for eval/new Function..."
EVALS=$(grep -rn "eval(\|new Function(" --include="*.js" --exclude-dir=node_modules . || true)
if [ -n "$EVALS" ]; then
  echo "   FAIL: eval() or new Function() found (CSP violation):"
  echo "$EVALS"
  FAILURES=$((FAILURES + 1))
else
  echo "   PASS: No eval/new Function"
fi

# 4. Background.js file size
echo "4. Checking background.js size..."
BG_SIZE=$(wc -c < background.js)
if [ "$BG_SIZE" -gt 204800 ]; then
  echo "   WARN: background.js is ${BG_SIZE} bytes (> 200KB)"
else
  echo "   PASS: background.js is ${BG_SIZE} bytes"
fi

# 5. Required files exist
echo "5. Checking required files..."
REQUIRED_FILES=(
  "manifest.json"
  "background.js"
  "content.js"
  "high-insight-audio/capture.js"
  "high-insight-audio/worklet-processor.js"
  "high-insight-transcriber/deepgram-client.js"
  "high-insight-transcriber/transcript-buffer.js"
  "high-insight-ai/claude-client.js"
  "high-insight-ai/prompt-manager.js"
  "high-insight-ui/sidebar.html"
  "high-insight-ui/sidebar.css"
  "high-insight-ui/sidebar.js"
  "settings/settings.html"
  "settings/settings.js"
  "prompts/system.md"
  "prompts/interview-mode.md"
  "prompts/meeting-mode.md"
)

for f in "${REQUIRED_FILES[@]}"; do
  if [ ! -f "$f" ]; then
    echo "   FAIL: Missing required file: $f"
    FAILURES=$((FAILURES + 1))
  fi
done

if [ $FAILURES -eq 0 ]; then
  echo "   PASS: All required files present"
fi

# 6. web-ext lint (if available)
echo "6. Running web-ext lint (if installed)..."
if command -v web-ext &> /dev/null; then
  web-ext lint --source-dir=. --warnings-as-errors || FAILURES=$((FAILURES + 1))
else
  echo "   SKIP: web-ext not installed (npm install -g web-ext)"
fi

echo ""
echo "=== Results ==="
if [ $FAILURES -gt 0 ]; then
  echo "FAIL: $FAILURES check(s) failed"
  exit 1
else
  echo "PASS: All checks passed"
  exit 0
fi

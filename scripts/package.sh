#!/bin/bash
# high-insight-extension — Packaging script for Chrome Web Store
# Usage: bash scripts/package.sh

set -e

# Read version from manifest.json
VERSION=$(node -e "console.log(JSON.parse(require('fs').readFileSync('manifest.json','utf8')).version)")
OUTFILE="high-insight-v${VERSION}.zip"

echo "Packaging high-insight-extension v${VERSION}..."

# Verify manifest version is MV3
MV=$(node -e "console.log(JSON.parse(require('fs').readFileSync('manifest.json','utf8')).manifest_version)")
if [ "$MV" != "3" ]; then
  echo "ERROR: manifest_version is $MV, expected 3"
  exit 1
fi

# Check that no console.log statements remain in production files (excluding tests)
LOGS=$(grep -rn "console.log" --include="*.js" --exclude-dir=tests --exclude-dir=node_modules --exclude-dir=scripts . || true)
if [ -n "$LOGS" ]; then
  echo "WARNING: console.log found in production files:"
  echo "$LOGS"
  echo ""
  echo "Consider removing or gating behind DEBUG flag."
fi

# Check background.js size
BG_SIZE=$(wc -c < background.js)
if [ "$BG_SIZE" -gt 204800 ]; then
  echo "WARNING: background.js is ${BG_SIZE} bytes (> 200KB service worker budget)"
fi

# Remove old package if exists
rm -f "$OUTFILE"

# Create zip excluding dev files
zip -r "$OUTFILE" . \
  --exclude "*.git*" \
  --exclude "node_modules/*" \
  --exclude "tests/*" \
  --exclude "scripts/*" \
  --exclude "*.zip" \
  --exclude "package.json" \
  --exclude "package-lock.json" \
  --exclude ".eslintrc*" \
  --exclude "*.md" \
  --exclude "skills/*"

echo ""
echo "Created: $OUTFILE ($(wc -c < "$OUTFILE") bytes)"
echo "Ready for Chrome Web Store upload."

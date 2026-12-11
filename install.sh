#!/bin/bash
# Mürekkep — macOS installer.
# Downloads the latest release, installs it to /Applications (or ~/Applications) and opens it.
# Usage: curl -fsSL https://raw.githubusercontent.com/Bihruze/murekkep/main/install.sh | bash
set -euo pipefail

URL="https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Mac.zip"
APP="Mürekkep.app"

if [ "$(uname -s)" != "Darwin" ]; then echo "This installer is for macOS."; exit 1; fi
if [ "$(uname -m)" != "arm64" ]; then echo "Mürekkep needs a Mac with Apple Silicon (M1 or later)."; exit 1; fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "Downloading Mürekkep…"
curl -fL --progress-bar -o "$TMP/Murekkep-Mac.zip" "$URL"
ditto -x -k "$TMP/Murekkep-Mac.zip" "$TMP"

DEST="/Applications"
[ -w "$DEST" ] || DEST="$HOME/Applications"
mkdir -p "$DEST"

osascript -e 'tell application id "local.murekkep" to quit' >/dev/null 2>&1 || true
rm -rf "$DEST/$APP"
ditto "$TMP/$APP" "$DEST/$APP"
xattr -dr com.apple.quarantine "$DEST/$APP" 2>/dev/null || true

echo "Installed to $DEST/$APP"
open "$DEST/$APP"

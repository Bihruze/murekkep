#!/bin/bash
# Mürekkep — macOS installer.
# Downloads the latest release, installs it to /Applications (or ~/Applications) and opens it.
# Usage: curl -fsSL https://raw.githubusercontent.com/Bihruze/murekkep/main/install.sh | bash
# Overrides (mainly for testing): MUREKKEP_URL (zip URL, file:// works), MUREKKEP_DEST (target folder),
# MUREKKEP_NO_OPEN=1 (do not quit the running app or open the new one).
set -euo pipefail

URL="${MUREKKEP_URL:-https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Mac.zip}"
APP="Mürekkep.app"

if [ "$(uname -s)" != "Darwin" ]; then echo "This installer is for macOS."; exit 1; fi
# `uname -m` says x86_64 when the terminal runs under Rosetta; ask the hardware instead.
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then ARCH=arm64; else ARCH=x86_64; fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "Downloading Mürekkep…"
curl -fL --progress-bar -o "$TMP/Murekkep-Mac.zip" "$URL"
mkdir -p "$TMP/x"
ditto -x -k "$TMP/Murekkep-Mac.zip" "$TMP/x"
SRC="$TMP/x/$APP"
if [ ! -d "$SRC" ]; then echo "The download does not contain $APP."; exit 1; fi

BIN="$SRC/Contents/MacOS/Murekkep"
if ! lipo -archs "$BIN" 2>/dev/null | tr ' ' '\n' | grep -qx "$ARCH"; then
  if [ "$ARCH" = x86_64 ]; then echo "This release of Mürekkep needs a Mac with Apple Silicon (M1 or later)."
  else echo "This release of Mürekkep does not run on this Mac ($ARCH)."; fi
  exit 1
fi

if [ -n "${MUREKKEP_DEST:-}" ]; then DEST="$MUREKKEP_DEST"
else
  DEST="/Applications"
  [ -w "$DEST" ] || DEST="$HOME/Applications"
fi
mkdir -p "$DEST"

if [ -z "${MUREKKEP_NO_OPEN:-}" ] && pgrep -xq Murekkep; then
  osascript -e 'tell application id "local.murekkep" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do pgrep -xq Murekkep || break; sleep 0.5; done
fi

# Copy next to the old app first, then swap: a failed copy never leaves a half-installed app behind.
NEW="$DEST/.$APP.new"
rm -rf "$NEW"
ditto "$SRC" "$NEW"
xattr -dr com.apple.quarantine "$NEW" 2>/dev/null || true
rm -rf "$DEST/$APP"
mv "$NEW" "$DEST/$APP"

echo "Installed to $DEST/$APP"
[ -n "${MUREKKEP_NO_OPEN:-}" ] || open "$DEST/$APP"

#!/usr/bin/env bash
# Linux smoke test (CI): opens a book with the --snapshot test harness under a virtual X server and fails
# when the app does not start, a JS error appears, the book is not open in the reader, or no PNG is written.
#
#   tools/linux-smoke.sh <name> <book.epub> <out-dir> <command…>
#   tools/linux-smoke.sh dev  /tmp/t.epub shots npx electron .
#   tools/linux-smoke.sh appimage /tmp/t.epub shots dist/Murekkep-Linux-x86_64.AppImage --appimage-extract-and-run
#
# Writes <out-dir>/<name>.png and <out-dir>/<name>.log. Needs xvfb-run (apt: xvfb). Never uses the real data
# folder: MUREKKEP_HOME is a fresh temporary directory for every run.
set -uo pipefail

name="$1"; book="$2"; outdir="$3"; shift 3
mkdir -p "$outdir"
png="$(cd "$outdir" && pwd)/$name.png"
log="$(cd "$outdir" && pwd)/$name.log"
rm -f "$png"
home="$(mktemp -d)"

echo "::group::smoke $name: $*"
MUREKKEP_HOME="$home" timeout 120 xvfb-run -a -s "-screen 0 1280x1024x24" \
  "$@" --open "$book" --snapshot "$png" --delay 4 --width 1100 --js "App.next(); new Promise(r => setTimeout(r, 1500)).then(() => 1)" >"$log" 2>&1
code=$?
cat "$log"
echo "::endgroup::"

fail() { echo "::error title=Linux smoke test ($name)::$1"; exit 1; }

[ "$code" -eq 0 ] || fail "exit code $code (124 = timed out)"
if grep -E '^(JSERR|HATA|SNAPSHOT):' "$log"; then fail "error lines in the output (see above)"; fi

dbg="$(grep -m1 '^DEBUG: ' "$log" | sed 's/^DEBUG: //')"
[ -n "$dbg" ] || fail "no DEBUG line: the page never finished loading"
DBG="$dbg" node -e '
  const d = JSON.parse(process.env.DBG);
  const bad = [];
  if (d.view !== "reader") bad.push("view is " + d.view + ", expected reader (book did not open)");
  if (!d.book || d.book.format !== "epub") bad.push("no EPUB open");
  else if (!(d.book.spine >= 2)) bad.push("spine has " + d.book.spine + " chapters, expected 2");
  if (Array.isArray(d.errors) ? d.errors.length : d.errors) bad.push("page errors: " + JSON.stringify(d.errors));
  if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
  console.log("reader OK:", JSON.stringify(d.book), "status:", d.status);
' || fail "App.debug() check failed: $dbg"

[ -s "$png" ] || fail "no screenshot written"
[ "$(head -c 8 "$png" | od -An -tx1 | tr -d ' \n')" = "89504e470d0a1a0a" ] || fail "screenshot is not a PNG"
size=$(stat -c %s "$png")
[ "$size" -gt 10000 ] || fail "screenshot is only $size bytes (blank page?)"
echo "smoke $name OK: $png ($size bytes)"
rm -rf "$home"

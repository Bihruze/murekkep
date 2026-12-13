#!/bin/zsh
# Mürekkep.app'i derler. Kullanım: ./build.sh [hedef klasör, varsayılan ~/Applications]
set -e
cd "$(dirname "$0")"
DEST="${1:-$HOME/Applications}"
APP="$DEST/Mürekkep.app"
BUILD="${BUILD_DIR:-.build}"
mkdir -p "$BUILD" "$DEST"

# ARCHS="arm64 x86_64" ./build.sh → Intel Mac'lerde de çalışan evrensel ikili (yayın için; derleme ~5 kat uzun sürer).
ARCHS="${ARCHS:-arm64}"
SLICES=()
for a in ${=ARCHS}; do
  swiftc -O -swift-version 5 -target "$a-apple-macosx13.0" main.swift ext/*.swift -o "$BUILD/Murekkep-$a"
  SLICES+=("$BUILD/Murekkep-$a")
done
lipo -create "${SLICES[@]}" -output "$BUILD/Murekkep"

if [ ! -f "$BUILD/AppIcon.icns" ]; then
  swiftc -swift-version 5 make_icon.swift -o "$BUILD/make_icon"
  "$BUILD/make_icon" "$BUILD/icon.png"
  ICONSET="$BUILD/AppIcon.iconset"
  rm -rf "$ICONSET"; mkdir -p "$ICONSET"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$BUILD/icon.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s*2)) $((s*2)) "$BUILD/icon.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$BUILD/AppIcon.icns"
fi

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BUILD/Murekkep" "$APP/Contents/MacOS/Murekkep"
cp Info.plist "$APP/Contents/Info.plist"
cp "$BUILD/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
cp -R web "$APP/Contents/Resources/web"
# Biçim dönüştürücüleri (JavaScriptCore'da çalışır); testler pakete girmez.
mkdir -p "$APP/Contents/Resources/convert"
cp convert/*.js "$APP/Contents/Resources/convert/"
codesign --force -s - "$APP" >/dev/null 2>&1
echo "Hazır: $APP"

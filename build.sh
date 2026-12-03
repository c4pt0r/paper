#!/bin/sh
# Build Paper.app (no Xcode project needed).
#   ./build.sh            build into build/Paper.app
#   ./build.sh --install  also copy to /Applications and link `paper` into ~/.local/bin
# Environment:
#   UNIVERSAL=1      arm64 + x86_64 binary (default: this machine's architecture)
#   VERSION=1.2.3    CFBundleShortVersionString (default: Info.plist's)
#   BUILD_NUMBER=42  CFBundleVersion
set -e
cd "$(dirname "$0")"
APP=build/Paper.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
ARCHS=$(uname -m)
[ -n "${UNIVERSAL:-}" ] && ARCHS="arm64 x86_64"
OBJ=$(mktemp -d); trap 'rm -rf "$OBJ"' EXIT
for arch in $ARCHS; do
  swiftc -O -swift-version 5 -target "$arch-apple-macos13" \
    -framework Cocoa -framework WebKit -framework Carbon \
    Sources/*.swift -o "$OBJ/Paper-$arch"
done
lipo -create "$OBJ"/Paper-* -output "$APP/Contents/MacOS/Paper"
cp -R web "$APP/Contents/Resources/web"
cp -R config "$APP/Contents/Resources/config"
mkdir -p "$APP/Contents/Resources/bin" && cp bin/paper "$APP/Contents/Resources/bin/paper"
cp -R plugins "$APP/Contents/Resources/plugins"   # installed into ~/.paper/plugins on first launch
cp Info.plist "$APP/Contents/Info.plist"
[ -n "${VERSION:-}" ] && plutil -replace CFBundleShortVersionString -string "$VERSION" "$APP/Contents/Info.plist"
[ -n "${BUILD_NUMBER:-}" ] && plutil -replace CFBundleVersion -string "$BUILD_NUMBER" "$APP/Contents/Info.plist"
cp assets/Paper.icns "$APP/Contents/Resources/Paper.icns"   # regenerate: assets/make-icon.sh
codesign --force --sign - "$APP" >/dev/null
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
echo "built $APP"
if [ "$1" = "--install" ]; then
  rm -rf /Applications/Paper.app && cp -R "$APP" /Applications/
  "$LSREGISTER" -u "$PWD/$APP" 2>/dev/null || true
  "$LSREGISTER" -f /Applications/Paper.app
  mkdir -p "$HOME/.local/bin" && ln -sf "$PWD/bin/paper" "$HOME/.local/bin/paper"
  # bundled plugins -> ~/.paper/plugins (never overwrites an installed one)
  mkdir -p "$HOME/.paper/plugins"
  for p in plugins/*/; do
    n=$(basename "$p"); [ -e "$HOME/.paper/plugins/$n" ] || cp -R "$p" "$HOME/.paper/plugins/$n"
  done
  echo "installed /Applications/Paper.app and ~/.local/bin/paper"
else
  "$LSREGISTER" -f "$APP"   # so paper:// (the CLI) finds this build
fi

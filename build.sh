#!/bin/sh
# Build Paper.app (no Xcode project needed).
#   ./build.sh            build into build/Paper.app
#   ./build.sh --install  also copy to /Applications and link `paper` into ~/.local/bin
set -e
cd "$(dirname "$0")"
APP=build/Paper.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos12" \
  -framework Cocoa -framework WebKit -framework Carbon \
  Sources/*.swift -o "$APP/Contents/MacOS/Paper"
cp -R web "$APP/Contents/Resources/web"
cp -R config "$APP/Contents/Resources/config"
mkdir -p "$APP/Contents/Resources/bin" && cp bin/paper "$APP/Contents/Resources/bin/paper"
cp Info.plist "$APP/Contents/Info.plist"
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

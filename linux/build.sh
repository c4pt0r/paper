#!/bin/sh
# Build Paper for Linux (GTK 4 + WebKitGTK 6.0).
#   linux/build.sh                    build into linux/build/paper (runs from the source tree)
#   linux/build.sh --install          also install to ~/.local (bin/paper, share/paper, .desktop, icon)
#   PREFIX=/usr/local linux/build.sh --install
# Dependencies (Debian / Ubuntu 24.04+):
#   sudo apt install build-essential cmake ninja-build libgtk-4-dev libwebkitgtk-6.0-dev nlohmann-json3-dev
# Fedora: gtk4-devel webkitgtk6.0-devel json-devel; Arch: gtk4 webkitgtk-6.0 nlohmann-json
set -e
cd "$(dirname "$0")"
PREFIX="${PREFIX:-$HOME/.local}"
GEN=""; command -v ninja >/dev/null && GEN="-G Ninja"
cmake -S . -B build $GEN -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" ${VERSION:+-DPAPER_VERSION="$VERSION"} >/dev/null
cmake --build build
echo "built linux/build/paper"
if [ "${1:-}" = "--install" ]; then
  cmake --install build >/dev/null
  command -v update-desktop-database >/dev/null && update-desktop-database "$PREFIX/share/applications" 2>/dev/null || true
  command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q "$PREFIX/share/icons/hicolor" 2>/dev/null || true
  echo "installed $PREFIX/bin/paper"
fi

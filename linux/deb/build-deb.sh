#!/bin/sh
# Build a .deb of Paper on Debian / Ubuntu (24.04+), from this source tree.
#   linux/deb/build-deb.sh [VERSION]      -> paper-editor_<version>_<arch>.deb in the current directory
# Needs the build dependencies from README plus dpkg-dev. The command is
# /usr/bin/paper-editor: libpaper-utils owns /usr/bin/paper.
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=$PWD
V="${1:-${VERSION:-0.1.0}}"
DEBV=$(printf %s "$V" | sed 's/-/~/')      # 0.0.0-dev.12 -> 0.0.0~dev.12 (sorts before 0.0.0)
ARCH=$(dpkg --print-architecture)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

cmake -S "$ROOT/linux" -B "$WORK/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr \
  -DPAPER_VERSION="$V" -DPAPER_BIN_NAME=paper-editor >/dev/null
cmake --build "$WORK/build" --target paper
PKG="$WORK/pkg"
DESTDIR="$PKG" cmake --install "$WORK/build" >/dev/null
strip --strip-unneeded "$PKG/usr/bin/paper-editor"
install -Dm644 "$ROOT/LICENSE" "$PKG/usr/share/doc/paper-editor/copyright"

# Shared-library dependencies, worked out from the binary (dpkg-shlibdeps wants a debian/control).
mkdir -p "$WORK/src/debian"
printf 'Source: paper-editor\n\nPackage: paper-editor\nArchitecture: any\n' > "$WORK/src/debian/control"
DEPENDS=$(cd "$WORK/src" && dpkg-shlibdeps -O "$PKG/usr/bin/paper-editor" | sed -n 's/^shlibs:Depends=//p')

mkdir -p "$PKG/DEBIAN"
cat > "$PKG/DEBIAN/control" <<EOF
Package: paper-editor
Version: $DEBV
Architecture: $ARCH
Maintainer: Paper <https://github.com/c4pt0r/paper>
Installed-Size: $(du -sk --exclude=DEBIAN "$PKG" | cut -f1)
Depends: $DEPENDS
Recommends: python3
Section: editors
Priority: optional
Homepage: https://github.com/c4pt0r/paper
Description: text editor as plain as a blank sheet of paper
 Paper is a minimal text editor with vim keys, a command palette, Markdown
 preview, AI templates and stdin/stdout plugins. GTK 4 + WebKitGTK shell.
EOF
dpkg-deb --root-owner-group --build "$PKG" "$OUT/paper-editor_${DEBV}_${ARCH}.deb"

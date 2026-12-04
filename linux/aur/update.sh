#!/bin/sh
# Bump the AUR packages to a release, after its CI has published the assets:
#   linux/aur/update.sh 0.2.0
# sets pkgver, pkgrel=1 and the checksums, and regenerates .SRCINFO. Then
# copy each folder's PKGBUILD and .SRCINFO into its AUR clone
# (ssh://aur@aur.archlinux.org/<name>.git), commit and push.
set -e
V="${1:?usage: $0 VERSION}"
cd "$(dirname "$0")"
for p in paper-editor paper-editor-bin; do
  (
    cd "$p"
    sed -i -e "s/^pkgver=.*/pkgver=$V/" -e "s/^pkgrel=.*/pkgrel=1/" PKGBUILD
    updpkgsums
    makepkg --printsrcinfo > .SRCINFO
    rm -f ./*.tar.gz ./*.pkg.tar.zst
    echo "$p $V: $(grep -m1 sha256sums PKGBUILD)"
  )
done

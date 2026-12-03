#!/bin/sh
# Regenerate assets/Paper.icns from assets/icon.svg.
set -e
cd "$(dirname "$0")"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
swiftc -O make-icon.swift -o "$TMP/make-icon" -framework AppKit
"$TMP/make-icon" icon.svg "$TMP/Paper.iconset"
iconutil -c icns "$TMP/Paper.iconset" -o Paper.icns
echo "wrote assets/Paper.icns"

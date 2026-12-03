#!/bin/sh
# Run the page tests (tests/page.test.js) without the native host.
#   tests/run.sh            headless Chrome
#   tests/run.sh --webkit   real WebKit (WKWebView), the engine Paper uses
# Exit code 1 on any FAIL.
set -e
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp -R web "$TMP/web"
cp tests/page.test.js "$TMP/web/test.js"
# capture uncaught errors so a crash is reported, then run the tests last
sed -e 's#<script src="js/theme.js"></script>#<script>window.__errors=[];addEventListener("error",e=>__errors.push(e.message+" @"+(e.filename||"").split("/").pop()+":"+e.lineno));</script>&#' \
    -e 's#<script src="js/main.js"></script>#&<script src="test.js"></script>#' web/index.html > "$TMP/web/test.html"

if [ "${1:-}" = "--webkit" ]; then
  swiftc -O -swift-version 5 tests/webkit-run.swift -o "$TMP/webkit-run" -framework Cocoa -framework WebKit
  "$TMP/webkit-run" "$TMP/web/test.html"
  exit $?
fi
"$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir="$TMP/profile" \
  --allow-file-access-from-files --virtual-time-budget=3000 \
  --dump-dom "file://$TMP/web/test.html" 2>/dev/null \
  | python3 -c '
import sys, re, html
m = re.search(r"<pre id=\"results\">(.*?)</pre>", sys.stdin.read(), re.S)
out = html.unescape(m.group(1)) if m else "FAIL no results (page crashed?)"
print(out)
sys.exit(1 if "FAIL" in out else 0)'

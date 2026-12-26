#!/bin/bash
# Builds an app that puts live progress on an iPhone simulator without a server, and leaves it zipped in .artifacts.
# Run on a Mac with Xcode, XcodeGen and Node, install the app, press its buttons, and look at the Lock Screen and the
# Dynamic Island. LIVE_PROGRESS_ORIGIN in the app's environment is where it reports a dismissal.
set -euo pipefail
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"
OUT="$PWD/.artifacts"
rm -rf "$OUT"
mkdir -p "$OUT"
node project.mjs
xcodegen generate --quiet --spec project.json
if ! xcodebuild -project LiveProgressProbe.xcodeproj -scheme LiveProgressProbe -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$OUT/derived" ARCHS=arm64 -jobs 3 \
  build >"$OUT/build.log" 2>&1; then
  grep -E "error:|\*\* .* FAILED" "$OUT/build.log" | sort -u | head -60
  exit 1
fi
WIDGET="$OUT/derived/Build/Products/Debug-iphonesimulator/LiveProgressProbe.app/PlugIns/NessieLiveProgressWidget.appex"
test -f "$WIDGET/cs.lproj/Localizable.strings" || { echo "The widget was built without its words"; exit 1; }
ditto -c -k --keepParent "$OUT/derived/Build/Products/Debug-iphonesimulator/LiveProgressProbe.app" \
  "$OUT/LiveProgressProbe.zip"
rm -rf "$OUT/derived"
ls -la "$OUT"

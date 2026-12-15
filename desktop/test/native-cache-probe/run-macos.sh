#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/../../.."
task_output="$PWD/desktop/test/native-cache-probe/artifacts"
task_app="$task_output/Nessie Cache Probe.app"
mkdir -p "$task_app/Contents/MacOS"
xcrun swiftc desktop/test/native-cache-probe/main.swift -o "$task_app/Contents/MacOS/cache-probe" -framework AppKit -framework WebKit
cat > "$task_app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.unlikeotherai.nessie.cache-engine-probe</string>
<key>CFBundleExecutable</key><string>cache-probe</string>
<key>CFBundleName</key><string>Nessie Cache Probe</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSPrincipalClass</key><string>NSApplication</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --options runtime --sign 'Developer ID Application: UnlikeOtherAI s.r.o. (23B7GTLBN7)' "$task_app"
codesign --verify --deep --strict "$task_app"
open -W "$task_app" --env "NESSIE_CACHE_PROBE_URL=$NESSIE_CACHE_PROBE_URL"
defaults read com.unlikeotherai.nessie.cache-engine-probe probeResult > "$NESSIE_CACHE_PROBE_OUTPUT"
cat "$NESSIE_CACHE_PROBE_OUTPUT"

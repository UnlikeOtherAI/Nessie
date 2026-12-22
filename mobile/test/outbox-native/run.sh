#!/bin/bash
# Builds the native Outbox pages into an app of their own, walks through one email on an iPhone
# simulator and leaves a picture of every step in .artifacts/shots.
# Run on a Mac with Xcode, XcodeGen and Node: mobile/test/outbox-native/run.sh
set -euo pipefail
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"
OUT="$PWD/.artifacts"
rm -rf "$OUT"
mkdir -p "$OUT/shots"

python3 glue.py
xcodegen generate --quiet

# An existing iPhone simulator; one that is shut down first, so a simulator someone is using is left alone.
UDID="${NESSIE_UI_SIMULATOR:-$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = [d for group in json.load(sys.stdin)["devices"].values() for d in group if "iPhone" in d["name"]]
devices.sort(key=lambda d: d["state"] != "Shutdown")
print(devices[0]["udid"] if devices else "")')}"
[ -n "$UDID" ] || { echo "No iPhone simulator is available."; exit 1; }
WAS_BOOTED=$(xcrun simctl list devices | grep -c "$UDID) (Booted)" || true)

OUTBOX_PORT="${OUTBOX_PORT:-0}" node server.mjs >"$OUT/server.log" 2>&1 &
SERVER=$!
cleanup() {
  kill "$SERVER" 2>/dev/null || true
  xcrun simctl uninstall "$UDID" works.nessie.outboxprobe >/dev/null 2>&1 || true
  xcrun simctl uninstall "$UDID" works.nessie.outboxprobe.tests.xctrunner >/dev/null 2>&1 || true
  [ "$WAS_BOOTED" != "0" ] || xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
  rm -rf "$OUT/derived"
}
trap cleanup EXIT

PORT=""
for _ in $(seq 50); do
  PORT=$(sed -n 's/^ready //p' "$OUT/server.log")
  [ -z "$PORT" ] || break
  sleep 0.2
done
[ -n "$PORT" ] || { echo "The example server did not start."; cat "$OUT/server.log"; exit 1; }

run_xcodebuild() {
  local log="$1"; shift
  xcodebuild "$@" -project OutboxProbe.xcodeproj -scheme OutboxProbe -destination "id=$UDID" \
    -derivedDataPath "$OUT/derived" -parallel-testing-enabled NO >"$log" 2>&1 && return 0
  grep -E "error:|\*\* .* FAILED" "$log" | sort -u | head -80
  return 1
}

echo "== build"
run_xcodebuild "$OUT/build.log" build-for-testing
echo "== journey"
# The software keyboard, not the Mac's.
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl spawn "$UDID" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true || true
TEST_RUNNER_OUTBOX_SHOTS="$OUT/shots" TEST_RUNNER_OUTBOX_ORIGIN="http://127.0.0.1:$PORT" \
  run_xcodebuild "$OUT/test.log" test-without-building
grep -E "Test Case .*(passed|failed)" "$OUT/test.log"

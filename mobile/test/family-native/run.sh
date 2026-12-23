#!/bin/bash
# Builds the whole native Nessie Family app into a probe app, signs in to the example server
# (server.mjs) and walks every screen as a parent, another grown-up, a child of ten and a child of
# six, on an iPhone and an iPad simulator. A picture of every step is left in .artifacts/shots.
# Run on a Mac with Xcode, XcodeGen and Node: mobile/test/family-native/run.sh
# FAMILY_ONLY="FamilySignInTests FamilyHomeTests/testHome" walks only those.
set -euo pipefail
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"
OUT="$PWD/.artifacts"
rm -rf "$OUT"
mkdir -p "$OUT/shots"

python3 ../outbox-native/glue.py "$OUT"
xcodegen generate --quiet

# Simulators of this run's own, so one somebody is using is left alone. NESSIE_UI_SIMULATORS names
# existing ones instead ("<iPhone id> <iPad id>").
MADE=""
# The newest installed iOS and the newest device of a kind that it runs.
make_device() {
  local name="$1" kind="$2" type runtime
  read -r type runtime < <(xcrun simctl list runtimes available -j | python3 -c '
import json, re, sys
runtimes = [r for r in json.load(sys.stdin)["runtimes"] if r.get("platform") == "iOS"]
for runtime in reversed(runtimes):
    kinds = [t for t in runtime.get("supportedDeviceTypes", []) if re.match(sys.argv[1], t["name"])]
    if kinds:
        print(kinds[-1]["identifier"], runtime["identifier"])
        break' "$kind")
  [ -n "${type:-}" ] && [ -n "${runtime:-}" ] || { echo "No simulator matching $kind can be made." >&2; return 1; }
  xcrun simctl create "$name" "$type" "$runtime"
}
if [ -n "${NESSIE_UI_SIMULATORS:-}" ]; then
  DEVICES="$NESSIE_UI_SIMULATORS"
else
  PHONE=$(make_device "family-probe-phone" 'iPhone [0-9]+$')
  PAD=$(make_device "family-probe-pad" 'iPad (Pro 11|Air 11|\(A16\)|\(10th)')
  [ -n "$PHONE" ] && [ -n "$PAD" ] || exit 1
  MADE="$PHONE $PAD"
  DEVICES="$MADE"
fi

FAMILY_PORT="${FAMILY_PORT:-0}" node server.mjs >"$OUT/server.log" 2>&1 &
SERVER=$!
cleanup() {
  kill "$SERVER" 2>/dev/null || true
  for device in $DEVICES; do
    xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  done
  for device in $MADE; do
    xcrun simctl delete "$device" >/dev/null 2>&1 || true
  done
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
  local log="$1" device="$2"; shift 2
  xcodebuild "$@" -project FamilyProbe.xcodeproj -scheme FamilyProbe -destination "id=$device" \
    -derivedDataPath "$OUT/derived" -parallel-testing-enabled NO >"$log" 2>&1 && return 0
  grep -E "error:|\*\* .* FAILED" "$log" | sort -u | head -80
  return 1
}

# Why the app died or stood still, when a journey fails: its newest crash report and its last lines.
why_failed() {
  local device="$1" report
  report=$(ls -t "$HOME/Library/Logs/DiagnosticReports"/FamilyProbe-*.ips 2>/dev/null | head -1 || true)
  if [ -n "$report" ] && [ "$report" -nt "$OUT/server.log" ]; then
    echo "== crash report $(basename "$report")"
    python3 crash.py "$report" || true
  fi
  echo "== the app's last lines"
  xcrun simctl spawn "$device" log show --last 3m --style compact \
    --predicate 'process == "FamilyProbe" AND messageType >= 16' 2>/dev/null | tail -30 | cut -c1-400 || true
}

ONLY=()
for name in ${FAMILY_ONLY:-}; do ONLY+=("-only-testing:FamilyProbeTests/$name"); done

FAILED=0
FIRST=1
for device in $DEVICES; do
  if [ "$FIRST" = 1 ]; then
    echo "== build"
    run_xcodebuild "$OUT/build.log" "$device" build-for-testing
    FIRST=0
    # FAMILY_BUILD_ONLY=1 stops here: the screens compile, and nothing is walked.
    [ -z "${FAMILY_BUILD_ONLY:-}" ] || exit 0
  fi
  echo "== journey on $device"
  xcrun simctl boot "$device" >/dev/null 2>&1 || true
  xcrun simctl bootstatus "$device" -b >/dev/null
  # The software keyboard, not the Mac's, and one that types what it is given: a word it would
  # finish by itself ("Egg" into "Eggs") reads as whole in the field and is sent a letter short.
  for domain in com.apple.keyboard.preferences com.apple.Preferences; do
    xcrun simctl spawn "$device" defaults write "$domain" DidShowContinuousPathIntroduction -bool true || true
    for key in KeyboardPrediction KeyboardShowPredictionBar KeyboardAutocorrection; do
      xcrun simctl spawn "$device" defaults write "$domain" "$key" -bool false || true
    done
  done
  if ! TEST_RUNNER_FAMILY_SHOTS="$OUT/shots" TEST_RUNNER_FAMILY_ORIGIN="http://127.0.0.1:$PORT" \
    run_xcodebuild "$OUT/test-$device.log" "$device" test-without-building ${ONLY[@]+"${ONLY[@]}"}; then
    FAILED=1
    why_failed "$device"
  fi
  grep -E "Test Case .*(passed|failed)|: error: " "$OUT/test-$device.log" | cut -c1-600 || true
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
done
exit "$FAILED"

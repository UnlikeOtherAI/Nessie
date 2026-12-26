#!/bin/bash
# Installs Nessie Family on an iPhone and an iPad simulator, signs in to the example server
# (server.mjs) and walks every screen as a parent, another grown-up, a child of ten and a child of
# six. A picture of every step is left in .artifacts/shots. The app is the one
# `NESSIE_APP_VARIANT=family node mobile/test/ios-app/build-simulator.mjs` builds.
# Run on a Mac with Xcode, XcodeGen and Node: mobile/test/family-native/run.sh <NessieFamily.app.zip>
# FAMILY_ONLY="FamilySignInTests FamilyHomeTests/testHome" walks only those.
set -euo pipefail
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -f "${1:-}" ] || { echo "Name the built app: run.sh <NessieFamily.app.zip>" >&2; exit 2; }
APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")"
OUT="$PWD/.artifacts"
rm -rf "$OUT"
mkdir -p "$OUT/shots"

ditto -x -k "$APP" "$OUT/app"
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

# The app has this address built in, so nothing else may hold the port.
FAMILY_PORT=6533 node server.mjs >"$OUT/server.log" 2>&1 &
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

for _ in $(seq 50); do
  grep -q '^ready ' "$OUT/server.log" && break
  sleep 0.2
done
grep -q '^ready ' "$OUT/server.log" || { echo "The example server did not start."; cat "$OUT/server.log"; exit 1; }

run_xcodebuild() {
  local log="$1" device="$2"; shift 2
  xcodebuild "$@" -project FamilyWalk.xcodeproj -scheme FamilyWalk -destination "id=$device" \
    -derivedDataPath "$OUT/derived" -parallel-testing-enabled NO >"$log" 2>&1 && return 0
  grep -E "error:|\*\* .* FAILED" "$log" | sort -u | head -80
  return 1
}

# Why the app died or stood still, when a journey fails: its newest crash report and its last lines.
why_failed() {
  local device="$1" report
  report=$(ls -t "$HOME/Library/Logs/DiagnosticReports"/NessieFamily-*.ips 2>/dev/null | head -1 || true)
  if [ -n "$report" ] && [ "$report" -nt "$OUT/server.log" ]; then
    echo "== crash report $(basename "$report")"
    python3 crash.py "$report" || true
  fi
  echo "== the app's last lines"
  xcrun simctl spawn "$device" log show --last 3m --style compact \
    --predicate '(process == "NessieFamily" AND messageType >= 16) OR subsystem == "com.apple.AuthenticationServices"' \
    2>/dev/null | tail -60 | cut -c1-400 || true
}

# What to walk in the light and what in the dark. The dark has a pass of its own.
LIGHT=()
DARK=()
for name in ${FAMILY_ONLY:-}; do
  case "$name" in
    FamilyDarkTests*) DARK+=("-only-testing:FamilyWalk/$name") ;;
    *) LIGHT+=("-only-testing:FamilyWalk/$name") ;;
  esac
done
if [ -z "${FAMILY_ONLY:-}" ]; then
  LIGHT=("-skip-testing:FamilyWalk/FamilyDarkTests")
  DARK=("-only-testing:FamilyWalk/FamilyDarkTests")
fi

# What a build with a web page left in the app, and beside it what the browser of an agent keeps.
BUNDLE=works.nessie.family
EARLIER="WebKit/$BUNDLE/WebsiteData/Default/page Caches/$BUNDLE/WebKit/NetworkCache/page"
KEPT="WebKit/$BUNDLE/WebsiteDataStore/kelpie/kept"

leave_earlier_page() {
  local library file
  library="$(xcrun simctl get_app_container "$1" "$BUNDLE" data)/Library"
  for file in $EARLIER $KEPT; do
    mkdir -p "$library/$(dirname "$file")"
    echo kept >"$library/$file"
  done
}

earlier_page_is_gone() {
  local library file
  library="$(xcrun simctl get_app_container "$1" "$BUNDLE" data)/Library"
  for file in $EARLIER; do
    [ ! -e "$library/$file" ] || { echo "error: the earlier web page is still here: $file"; return 1; }
  done
  [ -e "$library/$KEPT" ] || { echo "error: the browser's own store went with the earlier page"; return 1; }
  echo "The earlier web page is gone and the browser's own store is not."
}

# walk <device> <light|dark> <selection…>
walk() {
  local device="$1" look="$2" log="$OUT/test-$1-$2.log"; shift 2
  [ "$#" -gt 0 ] || return 0
  xcrun simctl ui "$device" appearance "$look"
  if ! TEST_RUNNER_FAMILY_SHOTS="$OUT/shots" run_xcodebuild "$log" "$device" test-without-building "$@"; then
    FAILED=1
    why_failed "$device"
  fi
  grep -E "Test Case .*(passed|failed)|: error: " "$log" | cut -c1-600 || true
}

FAILED=0
FIRST=1
for device in $DEVICES; do
  if [ "$FIRST" = 1 ]; then
    echo "== build"
    run_xcodebuild "$OUT/build.log" "$device" build-for-testing
    FIRST=0
  fi
  echo "== journey on $device"
  xcrun simctl boot "$device" >/dev/null 2>&1 || true
  xcrun simctl bootstatus "$device" -b >/dev/null
  xcrun simctl install "$device" "$OUT/app/NessieFamily.app"
  # The software keyboard, not the Mac's, and one that types what it is given: a word it would
  # finish by itself ("Egg" into "Eggs") reads as whole in the field and is sent a letter short.
  for domain in com.apple.keyboard.preferences com.apple.Preferences; do
    xcrun simctl spawn "$device" defaults write "$domain" DidShowContinuousPathIntroduction -bool true || true
    for key in KeyboardPrediction KeyboardShowPredictionBar KeyboardAutocorrection; do
      xcrun simctl spawn "$device" defaults write "$domain" "$key" -bool false || true
    done
  done
  leave_earlier_page "$device"
  walk "$device" light ${LIGHT[@]+"${LIGHT[@]}"}
  walk "$device" dark ${DARK[@]+"${DARK[@]}"}
  earlier_page_is_gone "$device" || FAILED=1
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
done
exit "$FAILED"

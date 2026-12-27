#!/bin/bash
# Lints, builds and tests NessieUI on an iPhone simulator, then runs the gallery app once to
# write a picture of every page and example into ios/.artifacts/snapshots.
# Run from anywhere on a Mac with Xcode, XcodeGen and SwiftLint: packages/mobile-ui/ios/scripts/verify.sh
set -euo pipefail
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")/../.."

OUT="$PWD/ios/.artifacts"
if [ -n "${NESSIE_UI_DERIVED_DATA:-}" ]; then
  case "$NESSIE_UI_DERIVED_DATA" in
    /*) DERIVED="$NESSIE_UI_DERIVED_DATA" ;;
    *) DERIVED="$PWD/$NESSIE_UI_DERIVED_DATA" ;;
  esac
else
  DERIVED="$OUT/derived"
fi
rm -rf "$OUT"
mkdir -p "$OUT/snapshots" "$DERIVED"

echo "== swiftlint"
LINT=0
swiftlint lint --quiet || LINT=$?

# An existing iPhone simulator; one that is shut down first, so a simulator someone is using is left alone.
UDID="${NESSIE_UI_SIMULATOR:-$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = [d for group in json.load(sys.stdin)["devices"].values() for d in group if "iPhone" in d["name"]]
devices.sort(key=lambda d: d["state"] != "Shutdown")
print(devices[0]["udid"] if devices else "")')}"
[ -n "$UDID" ] || { echo "No iPhone simulator is available."; exit 1; }
WAS_BOOTED=$(xcrun simctl list devices | grep -c "$UDID) (Booted)" || true)
echo "== simulator $UDID"

# However the run ends, take the gallery off the simulator and shut the simulator down again if this
# run booted it: a simulator left running holds memory the Mac needs for the next job.
# NESSIE_UI_KEEP_APP=1 leaves the gallery installed, for a walkthrough by hand afterwards.
cleanup() {
  [ "${NESSIE_UI_KEEP_APP:-0}" = "1" ] || xcrun simctl uninstall "$UDID" works.nessie.ui.gallery >/dev/null 2>&1 || true
  [ "$WAS_BOOTED" != "0" ] || xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

run_xcodebuild() {
  local log="$1"; shift
  if ! xcodebuild "$@" >"$log" 2>&1; then
    grep -E "error:|warning:|\*\* .* FAILED|XCTAssert|failed" "$log" | head -80 || true
    echo "xcodebuild failed; the full log is $log"
    exit 1
  fi
  grep -E "warning:" "$log" | sort -u | head -40 || true
}

echo "== unit tests"
run_xcodebuild "$OUT/unit-tests.log" test -scheme NessieUI-Package -destination "id=$UDID" \
  -derivedDataPath "$DERIVED" -skipPackagePluginValidation
grep -E "Executed [0-9]+ tests" "$OUT/unit-tests.log" | tail -1

echo "== gallery app"
(cd ios/GalleryApp && xcodegen generate --quiet)
run_xcodebuild "$OUT/gallery-build.log" build -project ios/GalleryApp/NessieGalleryApp.xcodeproj \
  -scheme NessieGalleryApp -destination "id=$UDID" -derivedDataPath "$DERIVED" CODE_SIGNING_ALLOWED=NO
APP="$DERIVED/Build/Products/Debug-iphonesimulator/NessieGalleryApp.app"

echo "== snapshots"
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl install "$UDID" "$APP"
( sleep 360; xcrun simctl terminate "$UDID" works.nessie.ui.gallery >/dev/null 2>&1 || true ) &
WATCHDOG=$!
SIMCTL_CHILD_NESSIE_SNAPSHOT_DIR="$OUT/snapshots" \
  xcrun simctl launch --console "$UDID" works.nessie.ui.gallery >"$OUT/gallery-run.log" 2>&1 || true
kill "$WATCHDOG" 2>/dev/null || true
grep "NESSIE_SNAPSHOTS_WRITTEN" "$OUT/gallery-run.log" || { tail -30 "$OUT/gallery-run.log"; echo "The gallery wrote no pictures."; exit 1; }
COUNT=$(find "$OUT/snapshots" -name "*.png" | wc -l | tr -d ' ')
EXPECTED=$(grep -c 'NessieGalleryPage(' ios/Sources/NessieUIGallery/Gallery.swift)
EXPECTED=$((EXPECTED * 4))
echo "$COUNT / $EXPECTED pictures in $OUT/snapshots"
[ -n "${NESSIE_UI_DERIVED_DATA:-}" ] || rm -rf "$DERIVED"
[ "$COUNT" -eq "$EXPECTED" ] || { echo "Expected exact $EXPECTED phone and tablet pictures (got $COUNT)."; exit 1; }
[ "$LINT" = "0" ] || { echo "SwiftLint reported the violations above."; exit 1; }

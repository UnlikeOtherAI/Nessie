#!/bin/bash
set -euo pipefail
if [ "${NESSIE_KELPIE_TEST_CLEAN_ENV:-}" != 1 ]; then
    exec env -i HOME="$HOME" USER="$(id -un)" LOGNAME="$(id -un)" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" \
        DEVELOPER_DIR="$(xcode-select -p)" NESSIE_KELPIE_TEST_CLEAN_ENV=1 /bin/bash "$0" "$@"
fi
if [ "$#" -ne 2 ]; then echo "Usage: $0 <absolute-sdk-package> <absolute-new-output-directory>" >&2; exit 2; fi
package="$1"
out="$2"
case "$package:$out" in /*:/*) ;; *) exit 2 ;; esac
[ -d "$package/KelpieBrowser.framework" ] && [ ! -e "$out" ] || exit 2
root="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$out"
xcrun --sdk macosx swiftc -parse-as-library -sdk "$(xcrun --sdk macosx --show-sdk-path)" \
    -F "$package" -framework KelpieBrowser -framework AppKit -framework SwiftUI \
    -framework AppIntents -framework Metal -framework Accelerate -lc++ -Xlinker -ObjC \
    "$root/native/kelpie/apple/NessieKelpieGrant.swift" "$root/native/kelpie/apple/NessieKelpieTransport.swift" \
    "$root/native/kelpie/apple/NessieKelpieSession.swift" "$root/native/kelpie/apple/NessieKelpieController.swift" \
    "$root/native/kelpie/test/SessionBoundary.swift" -o "$out/session-boundary"
"$out/session-boundary"

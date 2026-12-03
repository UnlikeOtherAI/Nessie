#!/bin/bash
set -euo pipefail

mobile="$(cd "$(dirname "$0")/../.." && pwd)"
src="$mobile/modules/nessie-chat/ios"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cat "$src/ChatDictation.swift" "$mobile/test/chat-dictation/main.swift" > "$work/RecorderChecks.swift"
xcrun --sdk iphonesimulator swiftc -parse-as-library -swift-version 5 \
  -target "$(uname -m)-apple-ios17.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  "$src/ChatWire.swift" "$src/ChatDictationBridge.swift" "$work/RecorderChecks.swift" -o "$work/checks"
xcrun simctl spawn "${1:-booted}" "$work/checks"

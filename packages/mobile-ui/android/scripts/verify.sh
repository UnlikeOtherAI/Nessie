#!/bin/bash
# Checks the Jetpack Compose half of the library: compiles `:nessie-ui` with warnings as errors.
# Run from anywhere: bash packages/mobile-ui/android/scripts/verify.sh [gradle tasks]
set -euo pipefail
cd "$(dirname "$0")/.."

# Gradle finds the SDK through ANDROID_HOME. A worker that does not set it has the SDK where
# Android Studio puts it.
if [ -z "${ANDROID_HOME:-}" ]; then
  if [ -n "${ANDROID_SDK_ROOT:-}" ]; then
    ANDROID_HOME="$ANDROID_SDK_ROOT"
  elif [ "$(uname)" = "Darwin" ]; then
    ANDROID_HOME="$HOME/Library/Android/sdk"
  else
    ANDROID_HOME="$HOME/Android/Sdk"
  fi
fi
export ANDROID_HOME
[ -d "$ANDROID_HOME" ] || { echo "No Android SDK at $ANDROID_HOME; set ANDROID_HOME." >&2; exit 1; }

if [ -z "${JAVA_HOME:-}" ] && ! command -v java >/dev/null; then
  echo "No JDK: set JAVA_HOME to a JDK 17 or newer." >&2
  exit 1
fi

echo "Android SDK: $ANDROID_HOME"
echo "JDK: ${JAVA_HOME:-$(command -v java)}"

if [ "$#" -eq 0 ]; then set -- :nessie-ui:compileDebugKotlin; fi
# A snapshot taken on Windows carries no executable bit, so the wrapper is run through sh.
exec sh ./gradlew --no-daemon --console=plain "$@"

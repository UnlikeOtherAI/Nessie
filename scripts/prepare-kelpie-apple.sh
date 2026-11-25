#!/bin/bash
# Called by the macOS Cargo build; all generated app inputs stay inside its output directory.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
# Build tools receive paths and platform selection, never the developer's credential environment.
if [ "${NESSIE_KELPIE_APPLE_CLEAN_ENV:-}" != 1 ]; then
    read -r app_version bundle_version < <(node -e '
        const directory = process.argv[1] + "/desktop/src-tauri/"
        const base = require(directory + "tauri.conf.json")
        const store = process.env.CARGO_FEATURE_APP_STORE ? require(directory + "tauri.appstore.conf.json") : {}
        const overrides = JSON.parse(process.env.TAURI_CONFIG || "{}")
        const version = overrides.version ?? store.version ?? base.version
        const build = overrides.bundle?.macOS?.bundleVersion ?? store.bundle?.macOS?.bundleVersion ?? version
        console.log(version, build)
    ' "$root")
    exec env -i HOME="$HOME" USER="$(id -un)" LOGNAME="$(id -un)" PATH="$PATH" \
        TMPDIR="${TMPDIR:-/tmp}" DEVELOPER_DIR="$(xcode-select -p)" NESSIE_KELPIE_APPLE_CLEAN_ENV=1 \
        NESSIE_KELPIE_APP_VERSION="$app_version" NESSIE_KELPIE_BUNDLE_VERSION="$bundle_version" /bin/bash "$0" "$@"
fi

if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then echo "Usage: $0 <arm64|x86_64> <absolute-output-directory> [webkit|chromium]" >&2; exit 2; fi
arch="$1"
out="$2"
engines="${3:-webkit}"
case "$engines" in webkit|chromium) ;; *) exit 2 ;; esac
case "$arch" in arm64|x86_64) ;; *) exit 2 ;; esac
case "$out" in /*) ;; *) echo "Output directory must be absolute" >&2; exit 2 ;; esac
sdk="$root/vendor/kelpie"
revision="$(git -C "$sdk" rev-parse HEAD)"
pin="$(git -C "$root" ls-files --stage vendor/kelpie | awk '{print $2}')"
if [ "$pin" != "$revision" ]; then echo "Kelpie checkout does not match Nessie's source pin" >&2; exit 1; fi
if [ -n "$(git -C "$sdk" status --porcelain --untracked-files=no)" ]; then
    echo "Kelpie source must match its pinned revision" >&2; exit 1
fi
cd "$root"
swiftlint lint --strict --quiet --config native/kelpie/.swiftlint.yml
(cd "$sdk" && swiftlint lint --strict --quiet)
mkdir -p "$out"
package="$out/sdk-$revision-$arch-$engines"
if [ ! -e "$package" ]; then bash "$sdk/scripts/build-apple-sdk.sh" macosx "$arch" "$package" "$engines"; fi
if [ "$(cat "$package/revision.txt")" != "$revision" ] || [ "$(cat "$package/target.txt")" != "macosx:$arch" ] || [ "$(cat "$package/engines.txt")" != "$engines" ]; then
    echo "Kelpie SDK provenance does not match the native build" >&2; exit 1
fi
framework="$out/NessieKelpie.framework"
marker="$out/nessie-kelpie-generated.txt"
if [ -e "$framework" ]; then
    if [ -L "$framework" ] || [ ! -f "$marker" ] || [ "$(cat "$marker")" != 'Nessie Kelpie build output' ]; then
        echo "Refusing to replace an unowned framework" >&2; exit 1
    fi
    # The exact generated child of the caller's absolute Cargo output directory.
    rm -rf -- "$framework"
fi
version="$framework/Versions/A"
mkdir -p "$version/Resources"
browser_link=()
if [ "$engines" = chromium ]; then
    browser_link=(-F "$package/Frameworks" -framework "Chromium Embedded Framework")
    # The direct Mac packager signs and embeds these exact framework and helper products.
    runtime="$root/.artifacts/kelpie-macos/$arch/$revision"
    mkdir -p "$(dirname "$runtime")"
    if [ ! -d "$runtime" ]; then
        staged="$(mktemp -d "$(dirname "$runtime")/frameworks.XXXXXX")"
        ditto "$package/Frameworks" "$staged"
        mv "$staged" "$runtime"
    fi
fi
printf 'Nessie Kelpie build output\n' > "$marker"
xcrun --sdk macosx swiftc -emit-library -parse-as-library -module-name NessieKelpie \
    -sdk "$(xcrun --sdk macosx --show-sdk-path)" -target "$arch-apple-macos14.0" \
    -F "$package" -framework KelpieBrowser -framework AppKit -framework SwiftUI \
    -framework AppIntents -framework Metal -framework Accelerate -lc++ \
    ${browser_link[@]+"${browser_link[@]}"} -Xlinker -ObjC -Xlinker -install_name \
    -Xlinker '@rpath/NessieKelpie.framework/Versions/A/NessieKelpie' "$root/native/kelpie/apple/"*.swift -o "$version/NessieKelpie"
cat > "$version/Resources/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.unlikeotherai.nessie.kelpie</string>
<key>CFBundleName</key><string>NessieKelpie</string>
<key>CFBundleExecutable</key><string>NessieKelpie</string>
<key>CFBundlePackageType</key><string>FMWK</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
</dict></plist>
PLIST
plutil -insert CFBundleShortVersionString -string "$NESSIE_KELPIE_APP_VERSION" "$version/Resources/Info.plist"
plutil -insert CFBundleVersion -string "$NESSIE_KELPIE_BUNDLE_VERSION" "$version/Resources/Info.plist"
# Copy into the framework that contains Kelpie's resource anchor.
ditto "$package/KelpieBrowserResources.bundle" "$version/Resources/KelpieBrowserResources.bundle"
ln -sfn A "$framework/Versions/Current"
ln -sfn Versions/Current/NessieKelpie "$framework/NessieKelpie"
ln -sfn Versions/Current/Resources "$framework/Resources"
printf '%s\n' "$revision" > "$out/kelpie-revision.txt"

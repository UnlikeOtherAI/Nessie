#!/usr/bin/env bash
# Builds the ZIP OpenAI's plugin portal takes (docs/mcp-directory-submissions.md):
# plugin.json and mcp.json at its root and the logo under assets/, taken from
# the public site so there is one copy of it.
#
# Usage: infrastructure/mcp-listings/openai-plugin/build-zip.sh [output.zip]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="${1:-$PWD/nessie-openai-plugin.zip}"
out="$(cd "$(dirname "$out")" && pwd)/$(basename "$out")"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

cp "$here/plugin.json" "$here/mcp.json" "$stage/"
mkdir "$stage/assets"
cp "$repo/web/public/nessie-logo.png" "$stage/assets/logo.png"

rm -f "$out"
(cd "$stage" && zip -qrX "$out" plugin.json mcp.json assets)
echo "$out"

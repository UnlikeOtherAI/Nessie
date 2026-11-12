#!/usr/bin/env bash
set -euo pipefail

KEY_NAME="DEEPSIGNAL_MCP_APP_KEY"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
source "$SCRIPT_DIR/deployment-env.sh"

IFS= read -r app_key
if [[ ! "$app_key" =~ ^dsk_[A-Za-z0-9_-]{24,}$ ]]; then
  echo "Refusing to install an invalid DeepSignal-issued Nessie app key" >&2
  exit 1
fi

printf '%s=%s\n' "$KEY_NAME" "$app_key" | replace_deployment_env "$ENV_FILE" "$KEY_NAME"

unset app_key

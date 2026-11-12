#!/usr/bin/env bash
set -euo pipefail

APP_KEY_NAME="UOA_BILLING_APP_KEY_NESSIE"
ACTOR_KEY_NAME="UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
source "$SCRIPT_DIR/deployment-env.sh"

IFS= read -r app_key
IFS= read -r actor_private_jwk
if [[ ! "$app_key" =~ ^uoa_app_[A-Za-z0-9_-]{16,}$ ]]; then
  echo "Refusing to install an invalid Nessie UOA billing app key" >&2
  exit 1
fi
if ((${#actor_private_jwk} < 512 || ${#actor_private_jwk} > 16384)) \
  || [[ "${actor_private_jwk:0:1}" != "{" ]] \
  || [[ "${actor_private_jwk: -1}" != "}" ]]; then
  echo "Refusing to install an invalid Nessie UOA billing actor key" >&2
  exit 1
fi
if IFS= read -r _unexpected_input; then
  echo "Refusing to install multiline Nessie UOA billing credentials" >&2
  exit 1
fi

printf '%s=%s\n' "$APP_KEY_NAME" "$app_key" "$ACTOR_KEY_NAME" "$actor_private_jwk" \
  | replace_deployment_env "$ENV_FILE" "$APP_KEY_NAME" "$ACTOR_KEY_NAME"

unset app_key actor_private_jwk ACTOR_PRIVATE_JWK

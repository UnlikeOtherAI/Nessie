#!/usr/bin/env bash
set -euo pipefail

KEY_NAMES=("LEDGER_PROXY_TOKEN" "NESSIE_MODEL_API_KEY")
RETIRED_KEY_NAME="LEDGER_BILLING_READ_APP_KEY_NESSIE"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
source "$SCRIPT_DIR/deployment-env.sh"

IFS= read -r app_key
if [[ ! "$app_key" =~ ^lk_[A-Za-z0-9_-]{20,}$ ]]; then
  echo "Refusing to install an invalid Nessie Ledger application key" >&2
  exit 1
fi

if [[ -f "$ENV_FILE" ]]; then
  while IFS='=' read -r name value || [[ -n "${name:-}${value:-}" ]]; do
    if [[ "$name" == "${KEY_NAMES[0]}" || "$name" == "${KEY_NAMES[1]}" ]]; then
      continue
    fi
    normalized_value="${value#"${value%%[![:space:]]*}"}"
    normalized_value="${normalized_value%"${normalized_value##*[![:space:]]}"}"
    if [[ "$normalized_value" == *[[:space:]]#* ]]; then
      normalized_value="${normalized_value%%[[:space:]]#*}"
      normalized_value="${normalized_value%"${normalized_value##*[![:space:]]}"}"
    fi
    if [[ ${#normalized_value} -ge 2 ]]; then
      first_character="${normalized_value:0:1}"
      last_character="${normalized_value: -1}"
      if [[ "$first_character" == "'" && "$last_character" == "'" ]] ||
        [[ "$first_character" == '"' && "$last_character" == '"' ]]; then
        normalized_value="${normalized_value:1:${#normalized_value}-2}"
      fi
    fi
    if [[ -n "$name" && "$normalized_value" == "$app_key" ]]; then
      echo "Refusing to reuse the Nessie Ledger application key as $name" >&2
      exit 1
    fi
  done < "$ENV_FILE"
fi

printf '%s=%s\n' "${KEY_NAMES[0]}" "$app_key" "${KEY_NAMES[1]}" "$app_key" \
  | replace_deployment_env "$ENV_FILE" "${KEY_NAMES[@]}" "$RETIRED_KEY_NAME"

unset app_key

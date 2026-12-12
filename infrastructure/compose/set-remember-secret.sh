#!/usr/bin/env bash
set -euo pipefail

# NESSIE_REMEMBER_SECRET: the secret this Nessie shares with its memory service
# (remember.ninja holds the same value as RN_LEARNING_SECRET). The two sign
# what they send each other with it, and nothing else pairs them
# (docs/standards/agent-memories.md → "Pairing").
#
# The deploy pipes the GitHub Actions secret of the same name on standard
# input. The value is validated and installed into the host-only Compose .env.
# Unlike an optional integration's key, an absent or malformed one fails the
# deploy: the memory service's address is pinned in docker-compose.prod.yml,
# and an API or worker that has the address without the secret does not start.

KEY_NAME="NESSIE_REMEMBER_SECRET"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"

IFS= read -r secret || true
if [[ ! "$secret" =~ ^[A-Za-z0-9_-]{32,128}$ ]]; then
  echo "Refusing to deploy without a memory service secret of 32-128 URL-safe characters (the NESSIE_REMEMBER_SECRET Actions secret)" >&2
  exit 1
fi

umask 077
temp_file="$(mktemp "$SCRIPT_DIR/.env.tmp.XXXXXX")"
trap 'rm -f -- "$temp_file"' EXIT HUP INT TERM

if [[ -f "$ENV_FILE" ]]; then
  sed "/^${KEY_NAME}=/d" "$ENV_FILE" > "$temp_file"
fi
if [[ -s "$temp_file" && -n "$(tail -c 1 "$temp_file")" ]]; then
  printf '\n' >> "$temp_file"
fi
printf '%s=%s\n' "$KEY_NAME" "$secret" >> "$temp_file"
chmod 600 "$temp_file"
mv -f -- "$temp_file" "$ENV_FILE"
trap - EXIT HUP INT TERM
echo "Memory service: the shared secret is installed"

unset secret

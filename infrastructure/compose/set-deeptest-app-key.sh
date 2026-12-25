#!/usr/bin/env bash
# Installs Nessie's DeepTest2 application key (read from stdin, never an argument) and the
# DeepTest2 API origin into the production .env. Recreate nessie-api and nessie-worker afterwards.
#   printf '%s\n' "$key" | ./set-deeptest-app-key.sh [https://api.deeptest.live]
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
API_URL="${1:-https://api.deeptest.live}"

IFS= read -r app_key
if [[ ! "$app_key" =~ ^dtk_[A-Za-z0-9_-]{16,}$ ]]; then
  echo "Refusing to install an invalid DeepTest application key" >&2
  exit 1
fi
if [[ ! "$API_URL" =~ ^https://[a-z0-9.-]+$ ]]; then
  echo "Refusing a DeepTest API URL that is not a bare https origin" >&2
  exit 1
fi

umask 077
temp_file="$(mktemp "$SCRIPT_DIR/.env.tmp.XXXXXX")"
trap 'rm -f -- "$temp_file"' EXIT HUP INT TERM

if [[ -f "$ENV_FILE" ]]; then
  sed -e '/^DEEPTEST_APP_KEY=/d' -e '/^NESSIE_DEEPTEST_API_URL=/d' "$ENV_FILE" > "$temp_file"
fi
if [[ -s "$temp_file" && -n "$(tail -c 1 "$temp_file")" ]]; then
  printf '\n' >> "$temp_file"
fi
printf 'DEEPTEST_APP_KEY=%s\nNESSIE_DEEPTEST_API_URL=%s\n' "$app_key" "$API_URL" >> "$temp_file"
chmod 600 "$temp_file"
mv -f -- "$temp_file" "$ENV_FILE"
trap - EXIT HUP INT TERM

unset app_key

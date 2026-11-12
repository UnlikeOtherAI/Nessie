#!/usr/bin/env bash
# Make sure the host-only Compose .env carries the bearer the standalone worker
# presents on its WebSocket to every API replica (NESSIE_INTERNAL_SERVICE_SECRET,
# docs/deployment/configuration.md → "Worker ↔ API internal channel"). The API
# and the worker read the same value from this file, so it is generated here,
# on the host, once: a worker started without it refuses to start, and the
# first deploy that required it left production with a worker in a restart
# loop behind a green deploy. The value is never printed and never logged.
set -euo pipefail

ENV_FILE="${1:-.env}"
source "$(dirname -- "${BASH_SOURCE[0]}")/deployment-env.sh"
KEY_NAME="NESSIE_INTERNAL_SERVICE_SECRET"

if [ ! -f "$ENV_FILE" ]; then
  echo "Internal service secret preflight requires the host Compose .env file." >&2
  exit 1
fi

current="$(awk -v name="$KEY_NAME" '
  index($0, name "=") == 1 {
    print substr($0, length(name) + 2)
    exit
  }
' "$ENV_FILE")"
current="${current#"${current%%[![:space:]]*}"}"
current="${current%"${current##*[![:space:]]}"}"
if [ ${#current} -ge 2 ]; then
  first="${current:0:1}"
  last="${current: -1}"
  if { [ "$first" = "'" ] && [ "$last" = "'" ]; } || { [ "$first" = '"' ] && [ "$last" = '"' ]; }; then
    current="${current:1:${#current}-2}"
  fi
fi

if [ -n "$current" ]; then
  if [ ${#current} -lt 32 ]; then
    echo "Internal service secret preflight found a ${KEY_NAME} shorter than the 32 characters the worker and API require; replace it." >&2
    exit 1
  fi
  echo "Internal service secret preflight found the worker ↔ API channel secret configured."
  exit 0
fi

secret="$(openssl rand -hex 32)"
if [ ${#secret} -ne 64 ]; then
  echo "Internal service secret preflight could not generate a worker ↔ API channel secret." >&2
  exit 1
fi

{
  if [ -s "$ENV_FILE" ] && [ -n "$(tail -c 1 "$ENV_FILE")" ]; then
    printf '\n'
  fi
  printf '# Bearer the standalone worker presents to every API replica on its\n'
  printf '# local-inference channel; the same value is read by both containers.\n'
  printf '%s=%s\n' "$KEY_NAME" "$secret"
} | replace_deployment_env "$ENV_FILE" "$KEY_NAME"
unset secret

echo "Internal service secret preflight generated the worker ↔ API channel secret."

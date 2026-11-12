#!/usr/bin/env bash
# Validators own values and service policy; this module owns locked, atomic
# replacement of their settings. Keep the lock from the first read to rename.
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/deployment-lock.sh"
acquire_deployment_lock

replace_deployment_env() (
  set -euo pipefail
  local env_file="$1" name temp_file
  shift
  local filters=()
  for name in "$@"; do
    [[ "$name" =~ ^[A-Z][A-Z0-9_]*$ ]] || { echo 'Invalid environment key name' >&2; exit 1; }
    filters+=(-e "/^${name}=/d")
  done
  [ "${#filters[@]}" -gt 0 ] || { echo 'Environment keys are required' >&2; exit 1; }
  umask 077
  temp_file="$(mktemp "${env_file}.tmp.XXXXXX")"
  trap 'rm -f -- "$temp_file"' EXIT
  trap 'exit 1' HUP INT TERM
  if [ -f "$env_file" ]; then sed "${filters[@]}" "$env_file" > "$temp_file"; fi
  if [ -s "$temp_file" ] && [ -n "$(tail -c 1 "$temp_file")" ]; then printf '\n' >> "$temp_file"; fi
  cat >> "$temp_file"
  # Disabling an optional integration must not create a missing environment.
  # Decide under the lock, after reading stdin, so a concurrent install cannot
  # be missed by an unlocked exists check in a caller.
  if [ ! -e "$env_file" ] && [ ! -s "$temp_file" ]; then exit 0; fi
  chmod 600 "$temp_file"
  mv -f -- "$temp_file" "$env_file"
)

if [[ "${BASH_SOURCE[0]}" = "$0" ]]; then
  set -euo pipefail
  replace_deployment_env "$@"
fi

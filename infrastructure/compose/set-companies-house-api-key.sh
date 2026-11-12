#!/usr/bin/env bash
set -euo pipefail

# NESSIE_COMPANIES_HOUSE_API_KEY: the Companies House REST key Nessie reads the
# UK company register with, to prefill a number application's legal name and
# registered office (docs/deployment/configuration.md, "Business registers").
# Optional: the deploy pipes the GitHub Actions secret of the same name on
# standard input. A value is validated and installed into the host-only
# Compose .env, which API and worker both read; an empty line removes the key,
# so the host follows the secret and UK registration numbers are simply not
# looked up. An absent secret never fails the deploy; a malformed one does,
# because it can only be a mistake. The value is never printed.

KEY_NAME="NESSIE_COMPANIES_HOUSE_API_KEY"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
source "$SCRIPT_DIR/deployment-env.sh"

IFS= read -r secret || true
if [[ -n "$secret" && ! "$secret" =~ ^[A-Za-z0-9_-]{16,128}$ ]]; then
  echo "Refusing to install a Companies House API key that is not 16-128 URL-safe characters" >&2
  exit 1
fi

if [[ -z "$secret" && ! -f "$ENV_FILE" ]]; then
  echo "Companies House: no key set, so UK registration numbers are not looked up"
  exit 0
fi

if [[ -n "$secret" ]]; then
  printf '%s=%s\n' "$KEY_NAME" "$secret" | replace_deployment_env "$ENV_FILE" "$KEY_NAME"
  echo "Companies House: the API key is installed"
else
  replace_deployment_env "$ENV_FILE" "$KEY_NAME" < /dev/null
  echo "Companies House: no key set, so UK registration numbers are not looked up"
fi

unset secret

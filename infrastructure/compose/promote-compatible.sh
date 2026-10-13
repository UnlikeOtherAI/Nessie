#!/usr/bin/env bash
# Durable supported manual/rollback launcher. Install beside the guard outside
# the release tree once; use this entrypoint even when promoting older sources.
set -euo pipefail
state=/var/lib/nessie-deployment
release="${1:-/srv/nessie}"
[ -f "$state/credential-authority-guard.sh" ] || { echo 'Missing persistent authority guard' >&2; exit 1; }
version=0
if [ -f "$release/infrastructure/compose/deployment-compatibility" ]; then
  version="$(cat "$release/infrastructure/compose/deployment-compatibility")"
fi
printf '%s\n' "$version" | bash "$state/credential-authority-guard.sh" check-source
if [ -n "${NESSIE_IMAGE_TAG:-}" ]; then
  image="${NESSIE_IMAGE_REPO:-ghcr.io/unlikeotherai/nessie}-app:$NESSIE_IMAGE_TAG"
  docker pull "$image"
  bash "$state/credential-authority-guard.sh" check-image "$image"
fi
bash "$release/infrastructure/compose/redeploy.sh"

#!/usr/bin/env bash
# Durable supported manual/rollback launcher. Install beside the guard outside
# the release tree once; use this entrypoint even when promoting older sources.
set -euo pipefail
state=/var/lib/nessie-deployment
release="${1:-/srv/nessie}"
# Check only after obtaining the SAME lock as retirement. A pre-floor candidate
# waiting behind first cutover must see the newly armed floor before dispatch.
if [ "${_NESSIE_DEPLOY_LOCK_INHERITED:-}" = 1 ]; then
  [[ /proc/self/fd/9 -ef /var/lock/nessie-redeploy.lock ]] && flock -n 9 \
    || { echo 'Invalid inherited deployment lock' >&2; exit 1; }
else
  exec 9>/var/lock/nessie-redeploy.lock
  flock -w 1800 9 || { echo 'Another promotion holds the deployment lock' >&2; exit 1; }
fi
[ -f "$state/credential-authority-guard-v2.sh" ] || { echo 'Missing persistent authority guard' >&2; exit 1; }
version=0
if [ -f "$release/infrastructure/compose/deployment-compatibility" ]; then
  version="$(cat "$release/infrastructure/compose/deployment-compatibility")"
fi
printf '%s\n' "$version" | bash "$state/credential-authority-guard-v2.sh" check-source
# Old release scripts reopen fd 9 and acquire their own lock. Never dispatch one
# under our lock: only verified candidates supporting inherited-lock protocol
# may run, even on a host where retirement has not mutated the database yet.
[ "$(cat "$release/infrastructure/compose/deployment-lock-protocol" 2>/dev/null || true)" = 1 ] \
  || { echo 'Candidate lacks the supported deployment lock protocol' >&2; exit 1; }
if [ -n "${NESSIE_IMAGE_TAG:-}" ]; then
  image="${NESSIE_IMAGE_REPO:-ghcr.io/unlikeotherai/nessie}-app:$NESSIE_IMAGE_TAG"
  docker pull "$image"
  bash "$state/credential-authority-guard-v2.sh" check-image "$image"
fi
_NESSIE_DEPLOY_LOCK_INHERITED=1 bash "$release/infrastructure/compose/redeploy.sh"

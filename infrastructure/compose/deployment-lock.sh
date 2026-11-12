#!/usr/bin/env bash
# Source before reading or mutating deployment source, configuration or state.
# The lock inode lives outside the tree that rsync replaces.
acquire_deployment_lock() {
  if [ "${_NESSIE_DEPLOY_LOCK_INHERITED:-}" = 1 ]; then
    [[ /proc/self/fd/9 -ef /var/lock/nessie-redeploy.lock ]] && flock -n 9 \
      || { echo 'Invalid inherited deployment lock' >&2; return 1; }
  else
    exec 9>/var/lock/nessie-redeploy.lock
    flock -w 1800 9 || { echo 'Another operation holds the deployment lock' >&2; return 1; }
  fi
  export _NESSIE_DEPLOY_LOCK_INHERITED=1
}

if [[ "${BASH_SOURCE[0]:-}" = "$0" ]]; then
  set -euo pipefail
  acquire_deployment_lock
  exec "$@"
fi

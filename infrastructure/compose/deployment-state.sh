#!/usr/bin/env bash
# Durable source identity, separate from the authority compatibility floor.
# Call only under deployment-lock.sh's verified lock. A pending marker survives
# crashes, including activation succeeding before the success record is saved.
DEPLOYMENT_STATE=/var/lib/nessie-deployment

verify_live_containers() {
  local revision="$1" source_revision="$2" service ids id image label
  for service in nessie-api nessie-worker nessie-admin nessie-web; do
    ids="$(docker ps -q --filter label=com.docker.compose.project=compose \
      --filter "label=com.docker.compose.service=$service")" || return 1
    [ -n "$ids" ] || { echo "Live state: no running $service" >&2; return 1; }
    for id in $ids; do
      image="$(docker inspect --format '{{.Config.Image}}' "$id")" || return 1
      label="$(docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$id")" || return 1
      if [[ "${image##*:}" != "$revision" || "$label" != "$source_revision" ]]; then
        echo 'Live state: running image metadata does not match the recorded deployment' >&2
        return 1
      fi
    done
  done
}

read_live_deployment() {
  local record
  if [ -e "$DEPLOYMENT_STATE/promotion-pending" ]; then
    echo 'Live state: an activation has not recorded verified completion' >&2
    return 1
  fi
  record="$(cat "$DEPLOYMENT_STATE/live-revision" 2>/dev/null)" || {
    echo 'Live state: no verified deployment record' >&2; return 1;
  }
  if [[ ! "$record" =~ ^v1\ ([0-9a-f]{40})\ ([0-9a-f]{40})$ ]]; then
    echo 'Live state: invalid deployment record' >&2
    return 1
  fi
  verify_live_containers "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" || return 1
  printf '%s\n' "$record"
}

write_deployment_state() (
  set -euo pipefail
  local name="$1" value="$2" temporary
  install -d -m 700 "$DEPLOYMENT_STATE"
  umask 077
  temporary="$(mktemp "$DEPLOYMENT_STATE/$name.XXXXXX")"
  trap 'rm -f -- "$temporary"' EXIT
  trap 'exit 1' HUP INT TERM
  printf '%s\n' "$value" > "$temporary"
  sync -f "$temporary"
  mv -f -- "$temporary" "$DEPLOYMENT_STATE/$name"
  sync -f "$DEPLOYMENT_STATE"
)

begin_deployment() {
  write_deployment_state promotion-pending 'Activation has not recorded verified completion'
}

complete_deployment() {
  local revision="$1" source_revision="$2"
  if [[ ! "$revision" =~ ^[0-9a-f]{40}$ || ! "$source_revision" =~ ^[0-9a-f]{40}$ ]]; then
    echo 'Live state remains unknown: a verified SHA-tagged, revision-labelled deployment is required' >&2
    return 1
  fi
  verify_live_containers "$revision" "$source_revision" || return 1
  write_deployment_state live-revision "v1 $revision $source_revision"
  rm -f -- "$DEPLOYMENT_STATE/promotion-pending"
  sync -f "$DEPLOYMENT_STATE"
}

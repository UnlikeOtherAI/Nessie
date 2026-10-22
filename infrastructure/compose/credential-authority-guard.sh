#!/usr/bin/env bash
# Installed once OUTSIDE the release tree. Never replace it through rsync or
# rollback. All supported promotion paths consult it before syncing/starting.
set -euo pipefail
STATE_DIR=/var/lib/nessie-deployment
FLOOR="$STATE_DIR/compatibility-floor"
die() { echo "$*" >&2; exit 1; }
floor=0
if [ -e "$FLOOR" ]; then
  floor="$(cat "$FLOOR")"
  [[ "$floor" = 1 || "$floor" = 2 ]] || die 'Unknown deployment compatibility floor; refusing promotion'
fi
check_version() {
  case "$floor:$1" in
    0:*|1:1|1:2|2:2) ;;
    2:*) die 'Rollback refused: UOA identity and original credential authority require capability 2' ;;
    *) die 'Rollback refused: server Codex credential authority is permanently retired' ;;
  esac
}
check_image() {
  local image="$1"
  [ "$floor" = 0 ] || [ "$(image_version "$image")" = 1 ] \
    || die 'Rollback refused: server Codex credential authority is permanently retired'
  [ "$floor" != 2 ] || [ "$(uoa_image_version "$image")" = 1 ] \
    || die 'Rollback refused: image lacks UOA identity and original-authority capability'
}
uoa_image_version() {
  docker image inspect --format '{{index .Config.Labels "works.nessie.uoa-authority"}}' "$1"
}
image_version() {
  docker image inspect --format '{{index .Config.Labels "works.nessie.server-codex-retired"}}' "$1"
}
persist_marker() {
  local destination="$1" value="$2"
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR"
  printf '%s\n' "$value" > "$destination.pending"
  chmod 600 "$destination.pending"
  sync -f "$destination.pending"
  mv "$destination.pending" "$destination"
  sync -f "$STATE_DIR"
}

# Credential-capable containers across every Compose project, including legacy
# replicas and separately launched pollers. Also identify app-image one-shots.
# No token values or environment contents are emitted by this inventory.
runtime_containers() {
  local id image service project owned vault
  for id in $(docker ps -aq); do
    image="$(docker inspect -f '{{.Config.Image}}' "$id")"
    service="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")"
    project="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$id")"
    owned="$(docker inspect -f '{{index .Config.Labels "works.nessie.credential-runtime"}}' "$id")"
    vault="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$id" | grep -c '^NESSIE_SUBSCRIPTION_VAULT_' || true)"
    if [ "$vault" -gt 0 ] || [[ "$service" = nessie-api || "$service" = nessie-worker || "$owned" = true ]] \
      || { [ "$project" = compose ] && [[ "$service" = api || "$service" = worker ]]; } \
      || [[ "$image" = nessie-app:* || "$image" = */nessie-app:* || "$image" = nessie-app@* || "$image" = */nessie-app@* ]]; then
      printf '%s\n' "$id"
    fi
  done
}

# Supported host runtimes must be systemd-owned and declared one unit per line
# in the external inventory. Unmanaged Nessie node processes fail stop proof.
# The host grants admission exclusively through this launcher/Compose path.
prove_host_stopped() {
  local unit pid cwd command vault
  if [ -f "$STATE_DIR/credential-runtime-units" ]; then
    while IFS= read -r unit; do
      [ -n "$unit" ] || continue
      [[ "$unit" =~ ^nessie-[a-zA-Z0-9@_.-]+\.service$ ]] || die 'Invalid Nessie runtime unit inventory'
      systemctl mask --now "$unit" >/dev/null
      if systemctl is-active --quiet "$unit"; then die 'A declared Nessie runtime unit survived stop'; fi
    done < "$STATE_DIR/credential-runtime-units"
  fi
  for pid in /proc/[0-9]*; do
    [ -r "$pid/comm" ] || continue
    [[ "$(cat "$pid/comm" 2>/dev/null || true)" = node* ]] || continue
    cwd="$(readlink "$pid/cwd" 2>/dev/null || true)"
    command="$(tr '\0' ' ' < "$pid/cmdline" 2>/dev/null || true)"
    vault="$(tr '\0' '\n' < "$pid/environ" 2>/dev/null | grep -c '^NESSIE_SUBSCRIPTION_VAULT_' || true)"
    # Containers have their own /app cwd; their liveness is proved separately.
    if [ "${vault:-0}" -gt 0 ] \
      || { [[ "${cwd,,}" = *nessie* ]] && [[ "$command" = *api/* || "$command" = *worker/* || "$command" = *model-subscription* ]]; }; then
      die 'Unmanaged Nessie credential runtime remains on host; keep admission closed'
    fi
  done
}

case "${1:-}" in
  check-source)
    read -r version || version=0
    check_version "$version"
    ;;
  check-image)
    check_image "$2"
    ;;
  arm)
    [ "$(image_version "$2")" = 1 ] || die 'Retirement requires a verified server-Codex-disabled image'
    [ "$(uoa_image_version "$2")" = 1 ] || die 'UOA cutover requires a verified identity-authority image'
    # Atomic rename plus fsync: floor is durable BEFORE any retirement mutation.
    persist_marker "$FLOOR" 2
    ;;
  stop-proof)
    [[ "$floor" = 1 || "$floor" = 2 ]] || die 'Persist compatibility floor before stopping legacy authority'
    ids="$(runtime_containers)"
    for id in $ids; do docker update --restart=no "$id" >/dev/null; done
    for id in $ids; do docker stop "$id" >/dev/null; done
    prove_host_stopped
    # Reinventory, so a separately launched poller or an old replica that was
    # absent from the first snapshot cannot pass the proof.
    for id in $(runtime_containers); do
      running="$(docker inspect -f '{{.State.Running}}' "$id")"
      restart="$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$id")"
      [ "$running" = false ] && [ "$restart" = no ] || die 'Credential runtime survived stop or can automatically restart'
    done
    if [ "$floor" = 2 ]; then persist_marker "$STATE_DIR/uoa-holder-stop-complete" 2; fi
    ;;
  *) die 'Usage: credential-authority-guard.sh check-source|check-image IMAGE|arm IMAGE|stop-proof' ;;
esac

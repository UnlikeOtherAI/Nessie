#!/usr/bin/env bash
# Each systemd slot owns one runner identity and one disposable engine.
set -euo pipefail
cd /srv/forgejo/nessie-pr-runner
lane=${1:-linux}
case "$lane" in
  linux) identity=. ;;
  extra|main) identity=$lane ;;
  *) exit 2 ;;
esac
prefix=nessie-$lane-ci
runner=$prefix-worker
engine=$prefix-engine
socket=$prefix-socket
network=$prefix-network
runner_image=data.forgejo.org/forgejo/runner@sha256:89b58bbed7d829a0a9f50044440c6d7139df656fdb0e47767c1d7b46e48da3ac
engine_image=docker@sha256:5e9c9ba41ba85de700f2b27e8fca05e85c05c68a5412ac7fd790b07fe039262f

# A restarted supervisor can reattach to a job it already launched.
if [[ $(docker inspect -f '{{.State.Running}}' "$runner" 2>/dev/null || true) == true ]]; then
  docker wait "$runner" >/dev/null
fi
cleanup() {
  docker rm -fv "$runner" "$engine" >/dev/null 2>&1 || true
  docker volume rm "$socket" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
cleanup
claim=/run/$prefix/claim
exec 8>/run/lock/nessie-ci-dispatch
flock -x 8
reserved=()
for other in /run/nessie-{linux,extra,main}-ci/claim; do
  if [[ $other != "$claim" && -s $other ]]; then reserved+=("$(<"$other")"); fi
done
selection=$(python3 next-ci-job.py "$lane" "${reserved[@]}")
[[ -n $selection ]] || exit 0
read -r handle scope <<< "$selection"
printf '%s\n' "$handle" > "$claim"
flock -u 8
trap cleanup EXIT
cache_options=()
if [[ $scope != cold ]]; then
  cache_root=/var/cache/nessie-forgejo
  install -d -m 0700 "$cache_root" "$cache_root/locks"
  # Each runner opens its own Bolt database. Reuse the first available shard
  # for this ref, including when a subsequent check moves to a different slot.
  for shard in 0 1 2; do
    key=$scope.$shard
    exec 9>"$cache_root/locks/$key"
    flock -n 9 || continue
    # A supervisor can restart while its Docker job is still alive.
    [[ -z $(docker ps -q --filter "label=nessie.ci.cache=$key") ]] || continue
    install -d -m 0700 "$cache_root/$key" "$cache_root/$key/action-sources"
    touch "$cache_root/$key"
    cache_options=(
      --label "nessie.ci.cache=$key"
      --mount "type=bind,src=$cache_root/$key,dst=/data/.cache/actcache"
      --mount "type=bind,src=$cache_root/$key/action-sources,dst=/data/.cache/act"
    )
    break
  done
  # A pruning operation can briefly hold the last shard. The job can run cold.
fi
docker network create "$network" >/dev/null
docker volume create "$socket" >/dev/null
docker run --rm --network none --user 0 --entrypoint chown \
  -v "$socket:/socket" "$engine_image" 1000:1000 /socket
# Each job gets a fresh, unprivileged Docker daemon. Its containers can use
# Buildx and published service ports without access to the host Docker daemon.
docker run -d --name "$engine" --privileged --security-opt apparmor=rootlesskit \
  --network "$network" --memory=16g --cpus=4 --pids-limit=4096 \
  -e DOCKER_TLS_CERTDIR= -v "$socket:/run/user/1000" \
  "$engine_image" dockerd --host=unix:///run/user/1000/docker.sock >/dev/null
inner=(docker exec -i "$engine" docker -H unix:///run/user/1000/docker.sock)
for ((i=0; i<30; i++)); do
  if "${inner[@]}" info >/dev/null 2>&1; then break; fi
  sleep 1
done
"${inner[@]}" load < job-image.tar
docker run --name "$runner" --user 0 --network "$network" "${cache_options[@]}" \
  -e DOCKER_HOST=unix:///run/user/1000/docker.sock \
  -e GIT_CONFIG_GLOBAL=/settings/runner.gitconfig \
  -v "$socket:/run/user/1000:ro" \
  -v "$PWD/config.yml:/settings/config.yml:ro" \
  -v "$PWD/runner.gitconfig:/settings/runner.gitconfig:ro" \
  -v "$PWD/$identity/runner-token:/settings/runner-token:ro" \
  "$runner_image" forgejo-runner -c /settings/config.yml one-job \
  --url https://build1.unlikeotherai.com --uuid "$(cat "$identity/uuid")" \
  --token-url file:/settings/runner-token \
  --label ubuntu-latest:docker://nessie-ci-job:24.04 --handle "$handle"

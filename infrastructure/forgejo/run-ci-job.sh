#!/usr/bin/env bash
# Each systemd slot owns one runner identity and one job engine that it keeps
# between jobs. Every slot shares the Actions cache server and its network.
set -euo pipefail
cd /srv/forgejo/nessie-pr-runner
if [[ -f worker.env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./worker.env
  set +a
fi
slot=${1:?slot number}
[[ $slot =~ ^[1-9][0-9]?$ && -s slots/$slot/uuid && -s slots/$slot/runner-token ]] || exit 2
host_name=${NESSIE_CI_HOST:-$(hostname -s)}
dispatch_url=${NESSIE_CI_DISPATCH_URL:-}
dispatch_token_file=${NESSIE_DISPATCH_TOKEN_FILE:-/srv/forgejo/nessie-pr-runner/dispatch-token}
forgejo_url=${NESSIE_CI_FORGEJO_URL:-https://build1.unlikeotherai.com}
slot_mem=${NESSIE_CI_SLOT_MEM:-16g}
prefix=nessie-ci-$slot
runner=$prefix-worker
engine=$prefix-engine
network=nessie-ci
runner_image=data.forgejo.org/forgejo/runner@sha256:89b58bbed7d829a0a9f50044440c6d7139df656fdb0e47767c1d7b46e48da3ac
engine_image=docker@sha256:5e9c9ba41ba85de700f2b27e8fca05e85c05c68a5412ac7fd790b07fe039262f
inner=(docker exec -i "$engine" docker -H unix:///run/user/1000/docker.sock)
# Each slot gets a soft 6-CPU CFS budget (instead of hard 4-CPU pinning) so
# when only 1 or 2 PRs are active they burst across all 12 host CPUs with zero
# stranded cores, while explicit --test-concurrency and TURBO_CONCURRENCY prevent
# worker stampedes when all 6 slots are busy.
cpus=$(nproc)
slot_cpus=${NESSIE_CI_SLOT_CPUS:-$(( cpus >= 6 ? 6 : cpus ))}
local_cache=/var/cache/nessie-forgejo/local
verified_image_cache=/var/cache/nessie-forgejo/verified-production-images
mkdir -p "$local_cache/turbo" "$local_cache/compile-cache" "$local_cache/tsbuildinfo"
chmod 1777 "$local_cache" "$local_cache/turbo" "$local_cache/compile-cache" "$local_cache/tsbuildinfo"
if [[ -L $verified_image_cache ]]; then
  echo "Refusing symlinked verified image cache path: $verified_image_cache" >&2
  exit 1
fi
# Root-owned 0755 directory populated only by production/publish.py and mounted
# read-only into every slot engine so PR jobs can never write to it.
install -d -o 0 -g 0 -m 0755 "$verified_image_cache"
# The engine is replaced when what it should be started with changes.
spec="$engine_image cpus=$slot_cpus memory=$slot_mem cache=$local_cache verified_images=$verified_image_cache"

# A restarted supervisor can reattach to a job it already launched.
if [[ $(docker inspect -f '{{.State.Running}}' "$runner" 2>/dev/null || true) == true ]]; then
  docker wait "$runner" >/dev/null
fi
docker rm -fv "$runner" >/dev/null 2>&1 || true

claim=/run/$prefix/claim
mkdir -p "$(dirname "$claim")" /run/lock
exec 8>/run/lock/nessie-ci-dispatch
flock -x 8
reserved=()
for other in /run/nessie-ci-*/claim; do
  if [[ $other != "$claim" && -s $other ]]; then reserved+=("$(<"$other")"); fi
done
if [[ -n $dispatch_url ]]; then
  dispatch_token=$(cat "$dispatch_token_file")
  payload=$(python3 -c 'import json, sys; print(json.dumps({"host": sys.argv[1], "slot": int(sys.argv[2]), "active_handles": sys.argv[3:]}))' "$host_name" "$slot" "${reserved[@]}")
  handle=$(curl -fsS -m 15 -X POST \
    -H "Authorization: Bearer $dispatch_token" \
    -H "Content-Type: application/json" \
    -d "$payload" \
    "${dispatch_url%/}/next" \
    | python3 -c 'import json, sys; print(json.load(sys.stdin).get("handle") or "")')
else
  handle=$(python3 next-ci-job.py "$slot" "${reserved[@]}")
fi
[[ -n $handle ]] || exit 0
printf '%s\n' "$handle" > "$claim"
flock -u 8

release_claim() {
  rm -f "$claim"
  if [[ -n $dispatch_url && -n ${handle:-} ]]; then
    local tok body
    tok=$(cat "$dispatch_token_file" 2>/dev/null || true)
    body=$(python3 -c 'import json, sys; print(json.dumps({"host": sys.argv[1], "slot": int(sys.argv[2]), "handle": sys.argv[3]}))' "$host_name" "$slot" "$handle")
    curl -fsS -m 10 -X POST \
      -H "Authorization: Bearer $tok" \
      -H "Content-Type: application/json" \
      -d "$body" \
      "${dispatch_url%/}/release" >/dev/null 2>&1 || true
  fi
}
trap release_claim EXIT

# The engine is an unprivileged Docker daemon of this slot's own. Its job
# containers can use Buildx and published service ports without reaching the
# host daemon, and its images survive from one job to the next.
start_engine() {
  docker rm -fv "$engine" >/dev/null 2>&1 || true
  docker network inspect "$network" >/dev/null 2>&1 || docker network create "$network" >/dev/null
  docker volume create "$prefix-socket" >/dev/null
  # A daemon that stopped uncleanly leaves its socket and lock files behind.
  docker run --rm --network none --user 0 --entrypoint sh -v "$prefix-socket:/socket" "$engine_image" \
    -c 'find /socket -mindepth 1 -delete && chown 1000:1000 /socket'
  docker run -d --name "$engine" --label "nessie-ci-spec=$spec" --privileged \
    --security-opt apparmor=rootlesskit --network "$network" --memory="$slot_mem" \
    --cpus="$slot_cpus" --pids-limit=8192 --oom-score-adj=500 \
    -e DOCKER_TLS_CERTDIR= -v "$prefix-socket:/run/user/1000" \
    -v "$prefix-data:/home/rootless/.local/share/docker" \
    -v "$local_cache:/cache/nessie-ci" \
    -v "$verified_image_cache:/cache/nessie-ci-verified-images:ro" \
    "$engine_image" dockerd --host=unix:///run/user/1000/docker.sock >/dev/null
  for ((i=0; i<60; i++)); do
    if "${inner[@]}" info >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}
started_with=$(docker inspect -f '{{index .Config.Labels "nessie-ci-spec"}}' "$engine" 2>/dev/null || true)
if { [[ $started_with != "$spec" ]] || ! "${inner[@]}" info >/dev/null 2>&1; } && ! start_engine; then
  # Its stored images are a cache. A store the daemon cannot open is rebuilt.
  docker rm -fv "$engine" >/dev/null 2>&1 || true
  docker volume rm "$prefix-data" >/dev/null
  start_engine
fi

# A job's containers, volumes, networks and build cache go when it ends, and
# again before the next job in case the slot stopped part-way. The images a
# job pulls stay for the next one: the job image, its database and BuildKit.
clean_engine() {
  local leftover
  leftover=$("${inner[@]}" ps -aq)
  if [[ -n $leftover ]]; then
    # shellcheck disable=SC2086
    "${inner[@]}" rm -fv $leftover >/dev/null
  fi
  "${inner[@]}" volume prune -af >/dev/null
  "${inner[@]}" network prune -f >/dev/null
  "${inner[@]}" image prune -f >/dev/null
  "${inner[@]}" builder prune -af >/dev/null
}
clean_engine
stamp=$(stat -c '%s-%Y' job-image.tar)
loaded=$(docker exec "$engine" cat /home/rootless/.local/share/docker/job-image-stamp 2>/dev/null || true)
if [[ $loaded != "$stamp" ]] || ! "${inner[@]}" image inspect nessie-ci-job:24.04 >/dev/null 2>&1; then
  "${inner[@]}" load < job-image.tar
  docker exec "$engine" sh -c "printf '%s' '$stamp' > /home/rootless/.local/share/docker/job-image-stamp"
fi

# A job of a candidate the queue has moved past is stopped. Nobody wants its
# result, and its slot is needed by the candidate that replaced it. The runner
# does not end a job when asked to, so it is killed; Forgejo fails the job
# when it stops reporting.
(
  while sleep 20; do
    if [[ -n $dispatch_url ]]; then
      sup=$(curl -fsS -m 10 \
        -H "Authorization: Bearer $(cat "$dispatch_token_file")" \
        "${dispatch_url%/}/superseded?handle=${handle}" 2>/dev/null \
        | python3 -c 'import json, sys; print("superseded" if json.load(sys.stdin).get("superseded") else "")' 2>/dev/null || true)
    else
      sup=$(python3 next-ci-job.py --superseded "$handle" 2>/dev/null || true)
    fi
    if [[ $sup == superseded ]]; then
      docker kill "$runner" >/dev/null 2>&1 || true
      break
    fi
  done
) &
watch=$!
status=0
docker run --name "$runner" --user 0 --network "$network" \
  -e DOCKER_HOST=unix:///run/user/1000/docker.sock \
  -e GIT_CONFIG_GLOBAL=/settings/runner.gitconfig \
  -v "$prefix-socket:/run/user/1000:ro" \
  -v "$prefix-actions:/data/.cache/act" \
  -v "$PWD/config.yml:/settings/config.yml:ro" \
  -v "$PWD/runner.gitconfig:/settings/runner.gitconfig:ro" \
  -v "$PWD/cache-secret:/settings/cache-secret:ro" \
  -v "$PWD/slots/$slot/runner-token:/settings/runner-token:ro" \
  "$runner_image" forgejo-runner -c /settings/config.yml one-job \
  --url "$forgejo_url" --uuid "$(cat "slots/$slot/uuid")" \
  --token-url file:/settings/runner-token \
  --label ubuntu-latest:docker://nessie-ci-job:24.04 --handle "$handle" || status=$?
kill "$watch" 2>/dev/null || true
docker rm -fv "$runner" >/dev/null 2>&1 || true
clean_engine || true
exit "$status"

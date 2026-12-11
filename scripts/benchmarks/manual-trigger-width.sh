#!/usr/bin/env bash
# Run from a prepared Linux checkout (built workspace packages, generated Prisma client).
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
source_git=${TRIGGER_SOURCE_GIT:-git}
warm=$(realpath "${TRIGGER_PREPARED_CHECKOUT:-$root}")
entry=worker/test-harness/manual-trigger-width.test.ts
mode=${2:-width}
case "$mode" in width|--setup-control|--setup-reuse) ;; *) exit 2 ;; esac
revision=$(cd "$root" && "$source_git" rev-parse HEAD | tr -d '\r')
product=${TRIGGER_PRODUCT_REVISION:-$revision}
[[ "$product" =~ ^[0-9a-f]{40}$ ]]
out=$(realpath -m "${1:?supply a new output directory}")
mkdir "$out"
date +%s%3N > "$out/series.start"
if [[ "$mode" != width ]]; then
  # Freeze the fixture, observer and scorer outside the subject's writable mount.
  (cd "$root" && "$source_git" archive "$revision" "$entry" scripts/benchmarks \
    api/test/fixtures/trigger-resource-api.ts worker/test-harness/run-scoped-mock-provider.ts) | tar -x -C "$out"
  inputs=$out
  cmp "$warm/node_modules/.pnpm/lock.yaml" "$warm/pnpm-lock.yaml"
  printf '%s\n' "$revision" "$product" "$mode" > "$out/pins"
else
  inputs=$root
fi
overlays=()
if [[ "$warm" != "$root" ]]; then
  for input in api/src worker/src api/prisma packages pnpm-lock.yaml executor vendor/kelpie \
      worker/test-harness/pipeline.ts worker/test-harness/seed-scope.ts scripts/agent-permissions/loopback-only.cjs; do
    [[ $(cd "$root" && "$source_git" rev-parse "$product:$input" | tr -d '\r') == $(git -C "$warm" rev-parse "HEAD:$input") ]]
    git -C "$warm" diff --quiet HEAD -- "$input"
  done
  # The read-only checkout needs an existing mount point for the new test.
  entry=worker/test-harness/private-trigger-bulk.test.ts
  overlays+=(-v "$inputs/worker/test-harness/manual-trigger-width.test.ts:/work/$entry:ro")
  for helper in api/test/fixtures/trigger-resource-api.ts worker/test-harness/run-scoped-mock-provider.ts; do
    overlays+=(-v "$inputs/$helper:/work/$helper:ro")
  done
elif [[ "$mode" != width ]]; then
  [[ "$product" == "$revision" ]]
  (cd "$root" && "$source_git" diff --quiet HEAD)
  overlays+=(-v "$inputs/$entry:/work/$entry:ro")
fi
pg_image=pgvector/pgvector@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f
node_image=node@sha256:cc20f01f0ea153efb1ec65804424f45637920784bba93874171d228c386fcb5f
limits=(--cpuset-cpus 0,1)
db=$(docker run -d --pull=never --network none "${limits[@]}" --memory 2g --memory-swap 2g \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=width_template "$pg_image" -c track_commit_timestamp=on)
cache=
subject=
cleanup() {
  if [[ -n "$subject" ]]; then docker rm -f "$subject" >/dev/null 2>&1 || true; fi
  docker rm -fv "$db" >/dev/null
  if [[ -n "$cache" ]]; then docker volume rm "$cache" >/dev/null; fi
}
trap cleanup EXIT
for ((i=0; i<60; i++)); do
  docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres && break
  sleep 1
done
node=(docker run --rm --pull=never --network "container:$db" "${limits[@]}" --memory 4g --memory-swap 4g
  -v "$warm:/work:ro" "${overlays[@]}" -w /work)
"${node[@]}" -e DATABASE_URL=postgresql://postgres@127.0.0.1/width_template "$node_image" \
  node node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma > "$out/migrate.log"
trials=(pilot:3:3 a:3:60 b:6:60 c:6:60 d:3:60)
if [[ "$mode" != width ]]; then trials=(a:3:60 b:3:60); fi
if [[ "$mode" == --setup-reuse ]]; then cache=$(docker volume create); fi
for spec in "${trials[@]}"; do
  IFS=: read -r name width count <<<"$spec"
  database="trigger_width_$name"
  date +%s%3N > "$out/$name.clone-start"
  docker exec "$db" createdb -U postgres -T width_template "$database"
  trialout=$out
  extra=()
  if [[ "$mode" != width ]]; then
    trialout=$out/subject-$name
    mkdir "$trialout"
    extra+=(-e WIDTH_FREEZE_PLAN=1)
  fi
  if [[ -n "$cache" ]]; then
    access=ro
    if [[ "$name" == a ]]; then access=rw; fi
    extra+=(-v "$cache:/tmp/tsx-0:$access")
  fi
  date +%s%3N > "$out/$name.start"
  subject="width-${db:0:12}-$name"
  "${node[@]}" -v "$trialout:/out" "${extra[@]}" --name "$subject" -e NODE_ENV=test \
    -e 'NODE_OPTIONS=--max-old-space-size=3072 --require=/work/scripts/agent-permissions/loopback-only.cjs' \
    -e NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=ci-test \
    -e 'NESSIE_ENCRYPTION_KEY_RING={"ci-test":"ci-test-dedicated-encryption-root-material"}' \
    -e DATABASE_URL="postgresql://postgres@127.0.0.1/$database?connection_limit=12" \
    -e CASE_WORKERS="$width" -e CASE_COUNT="$count" -e WIDTH_RESULT="/out/$name.json" "$node_image" \
    node --import tsx --test --test-isolation=none --test-concurrency=1 \
      "$entry" > "$out/$name.log" 2>&1 &
  driver=$!
  if [[ "$mode" != width ]]; then
    while [[ ! -f "$trialout/$name.json.ready" ]]; do
      if ! kill -0 "$driver" 2>/dev/null; then wait "$driver"; exit 1; fi
      sleep 0.1
    done
    cp "$trialout/$name.json.plan" "$out/$name.plan"
    docker exec "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d "$database" -c \
      "BEGIN READ ONLY; SELECT json_build_array(id,target_thread_id,config->>'createdByUserId')
       FROM agent_triggers ORDER BY id; COMMIT" > "$out/$name.before"
    touch "$trialout/$name.json.ack"
  fi
  wait "$driver"
  subject=
  date +%s%3N > "$out/$name.end"
  if [[ "$mode" != width ]]; then cp "$trialout/$name.json" "$out/$name.json"; fi
done
measured=(a b c d)
if [[ "$mode" != width ]]; then measured=(a b); fi
for name in "${measured[@]}"; do
  docker exec -i "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d "trigger_width_$name" \
    < "$inputs/scripts/benchmarks/manual-trigger-width.sql" > "$out/$name.stages"
done
python3 "$inputs/scripts/benchmarks/manual-trigger-width.py" "$out" "${measured[@]}"
cleanup
trap - EXIT
date +%s%3N > "$out/series.end"

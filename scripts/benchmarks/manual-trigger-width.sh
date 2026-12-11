#!/usr/bin/env bash
# Run from a prepared Linux checkout (built workspace packages, generated Prisma client).
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
source_git=${TRIGGER_SOURCE_GIT:-git}
warm=$(realpath "${TRIGGER_PREPARED_CHECKOUT:-$root}")
entry=worker/test-harness/manual-trigger-width.test.ts
overlays=()
if [[ "$warm" != "$root" ]]; then
  for input in api/src worker/src api/prisma packages pnpm-lock.yaml executor vendor/kelpie \
      worker/test-harness/pipeline.ts worker/test-harness/seed-scope.ts scripts/agent-permissions/loopback-only.cjs; do
    [[ $(cd "$root" && "$source_git" rev-parse "HEAD:$input" | tr -d '\r') == $(git -C "$warm" rev-parse "HEAD:$input") ]]
    git -C "$warm" diff --quiet HEAD -- "$input"
  done
  # The read-only checkout needs an existing mount point for the new test.
  entry=worker/test-harness/private-trigger-bulk.test.ts
  overlays+=(-v "$root/worker/test-harness/manual-trigger-width.test.ts:/work/$entry:ro")
  for helper in api/test/fixtures/trigger-resource-api.ts worker/test-harness/run-scoped-mock-provider.ts; do
    overlays+=(-v "$root/$helper:/work/$helper:ro")
  done
fi
out=$(realpath -m "${1:?supply a new output directory}")
mkdir "$out"
pg_image=pgvector/pgvector@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f
node_image=node@sha256:cc20f01f0ea153efb1ec65804424f45637920784bba93874171d228c386fcb5f
limits=(--cpuset-cpus 0,1)
db=$(docker run -d --pull=never --network none "${limits[@]}" --memory 2g --memory-swap 2g \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=width_template "$pg_image" -c track_commit_timestamp=on)
trap 'docker rm -fv "$db" >/dev/null' EXIT
until docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres; do sleep 1; done
node=(docker run --rm --pull=never --network "container:$db" "${limits[@]}" --memory 4g --memory-swap 4g
  -v "$warm:/work:ro" -v "$out:/out" "${overlays[@]}" -w /work)
"${node[@]}" -e DATABASE_URL=postgresql://postgres@127.0.0.1/width_template "$node_image" \
  node node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma > "$out/migrate.log"
for spec in pilot:3:3 a:3:60 b:6:60 c:6:60 d:3:60; do
  IFS=: read -r name width count <<<"$spec"
  database="trigger_width_$name"
  docker exec "$db" createdb -U postgres -T width_template "$database"
  date +%s%3N > "$out/$name.start"
  "${node[@]}" -e NODE_ENV=test \
    -e 'NODE_OPTIONS=--max-old-space-size=3072 --require=/work/scripts/agent-permissions/loopback-only.cjs' \
    -e NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=ci-test \
    -e 'NESSIE_ENCRYPTION_KEY_RING={"ci-test":"ci-test-dedicated-encryption-root-material"}' \
    -e DATABASE_URL="postgresql://postgres@127.0.0.1/$database?connection_limit=12" \
    -e CASE_WORKERS="$width" -e CASE_COUNT="$count" -e WIDTH_RESULT="/out/$name.json" "$node_image" \
    node --import tsx --test --test-isolation=none --test-concurrency=1 \
      "$entry" > "$out/$name.log" 2>&1
  date +%s%3N > "$out/$name.end"
done
for name in a b c d; do
  docker exec -i "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d "trigger_width_$name" \
    < "$root/scripts/benchmarks/manual-trigger-width.sql" > "$out/$name.stages"
done
python3 "$root/scripts/benchmarks/manual-trigger-width.py" "$out" a b c d

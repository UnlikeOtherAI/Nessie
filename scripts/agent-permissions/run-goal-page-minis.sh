#!/usr/bin/env bash
# Minis WSL. The warmed candidate supplies read-only workspace dependencies and compiled packages.
set -euo pipefail
warm=${GOAL_WARM_WORKSPACE:-"$HOME/service-recovery-goal-306-retry"}
warm_revision=306835dc1b3dde6e9c6f98a96f9c1f415e5934d4
gitcmd=${GOAL_GIT:-git.exe}
fixture=$("$gitcmd" rev-parse HEAD | tr -d '\r')
product=${GOAL_PRODUCT:-$fixture}
mkdir -p .artifacts
out=$(mktemp -d "$PWD/.artifacts/goal-page-XXXXXX")
echo "$out"
mkdir "$out/overlay" "$out/raw"
"$gitcmd" archive "$fixture" worker/test-harness api/test/fixtures worker/test/db | tar -x -C "$out/overlay"
"$gitcmd" archive "$fixture" scripts/agent-permissions | tar -x -C "$out/overlay"
# Overlay only committed changed source, preserving the shared warm checkout.
mapfile -t changed < <("$gitcmd" diff --name-only "$warm_revision" "$product" -- api/src api/prisma worker/src packages pnpm-lock.yaml | tr -d '\r')
mounts=()
declare -A mounted
for path in "${changed[@]}"; do
  case "$path" in worker/src/*.ts|api/src/*.ts|packages/runtime/src/*.ts|packages/schemas/src/*.ts) ;; *) echo "Unsupported warm overlay $path" >&2; exit 1;; esac
  dir=${path%/*}
  if [[ -z "${mounted[$dir]:-}" ]]; then
    "$gitcmd" archive "$product" "$dir" | tar -x -C "$out/overlay"
    mounts+=(-v "$out/overlay/$dir:/app/$dir:ro")
    mounted[$dir]=1
  fi
done
# Compare the warm executable sources to the product independently of the fixture branch.
"$gitcmd" ls-tree -r "$product" -- api/src api/prisma worker/src packages pnpm-lock.yaml > "$out/product-tree"
python3 - "$warm" "$out/product-tree" "$out/overlay" <<'PY'
import hashlib, pathlib, sys
root = pathlib.Path(sys.argv[1])
checked = 0
for line in pathlib.Path(sys.argv[2]).read_text().splitlines():
    meta, name = line.split('\t', 1)
    if name.startswith('packages/') and not ('/src/' in name or name.endswith('/package.json')):
        continue
    overlay = pathlib.Path(sys.argv[3]) / name
    data = (overlay if overlay.exists() else root / name).read_bytes()
    assert hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest() == meta.split()[2], name
    checked += 1
print('Verified candidate blobs:', checked)
PY
db=$(docker run --detach --rm --pull=never --network none --cpus=1 --memory=1g \
  --tmpfs /var/lib/postgresql/data:rw,size=512m -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=live_goal_root_test \
  pgvector/pgvector@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f -c max_locks_per_transaction=256)
trap 'docker stop "$db" >/dev/null' EXIT
for i in {1..60}; do
  docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break
  sleep 1
done
node_image=node@sha256:cc20f01f0ea153efb1ec65804424f45637920784bba93874171d228c386fcb5f
args=("${mounts[@]}" --rm --pull=never --cpus=2 --memory=5g --network "container:$db" --read-only --tmpfs /tmp:rw,size=512m --tmpfs /root/.nessie:rw,size=128m
  -v "$warm:/app:ro" -v "$out/overlay/worker/test-harness:/app/worker/test-harness:ro"
  -v "$out/overlay/api/test/fixtures:/app/api/test/fixtures:ro" -v "$out/overlay/worker/test/db:/app/worker/test/db:ro"
  -v "$out/overlay/scripts/agent-permissions:/app/scripts/agent-permissions:ro" -v "$out/raw:/out"
  -e 'DATABASE_URL=postgresql://postgres@127.0.0.1:5432/live_goal_root_test?connection_limit=4&connect_timeout=45'
  -e NODE_OPTIONS=--require=/app/scripts/agent-permissions/loopback-only.cjs)
if [[ " ${changed[*]} " == *" packages/schemas/src/"* ]]; then
  mkdir "$out/schema-dist"
  args+=(-v "$out/schema-dist:/app/packages/schemas/dist")
  docker run "${args[@]}" -w /app/packages/schemas "$node_image" node --max-old-space-size=4096 /app/node_modules/typescript/bin/tsc \
    -p tsconfig.build.json --tsBuildInfoFile /tmp/schemas.tsbuildinfo > "$out/schemas-build.log"
fi
if [[ " ${changed[*]} " == *" packages/runtime/src/"* ]]; then
  mkdir "$out/runtime-dist"
  args+=(-v "$out/runtime-dist:/app/packages/runtime/dist")
  docker run "${args[@]}" -w /app/packages/runtime "$node_image" node --max-old-space-size=4096 /app/node_modules/typescript/bin/tsc \
    -p tsconfig.build.json --tsBuildInfoFile /tmp/runtime.tsbuildinfo > "$out/runtime-build.log"
fi
docker run "${args[@]}" -w /app/api "$node_image" node /app/node_modules/prisma/build/index.js migrate deploy > "$out/migrate.log"
docker exec -i "$db" psql -U postgres -d live_goal_root_test -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE goal_observer LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE goal_observer SET default_transaction_read_only TO on;
GRANT SELECT ON runs, outcome_jobs, independent_run_admission_receipts, agent_trigger_deliveries,
  thread_stream_events, queue_jobs, tool_calls, knowledge_page_shares, team_members TO goal_observer;
SQL
docker run "${args[@]}" -w /app/worker -e GOAL_PRODUCT="$product" -e GOAL_FIXTURE="$fixture" -e NESSIE_GOAL_OUTPUT=/out \
  -e NESSIE_PRIVATE_MATRIX=1 -e NESSIE_PRIVATE_MATRIX_OBSERVER_DIR=/out -e NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER=1 \
  -e NESSIE_GOAL_OBSERVER_HTTP=1 -e NESSIE_EXPLICIT_PROSPECTIVE_PAGES=1 -e NESSIE_EXPLICIT_EVIDENCE=/out \
  "$node_image" bash -ec '
  p=/app/scripts/agent-permissions
  node "$p/observe-goal-page-comparison.mjs" >/out/observer.log 2>&1 &
  observer=$!
  trap "kill $observer 2>/dev/null || true" EXIT
  node --import "$p/private-matrix-observer.mjs" --import tsx --import "$p/observe-worker-page-reader.mjs" \
    --test --test-concurrency=1 test-harness/goal-page-comparison.eval.ts >/out/subject.log 2>&1
  wait "$observer"'
if [[ "${GOAL_CHECK_RECEIPT:-0}" == 1 ]]; then
  docker run "${args[@]}" -w /app/worker \
    -e NESSIE_MODEL_PROVIDER=openai -e NESSIE_MODEL_API_KEY=synthetic -e OPENAI_API_KEY=synthetic \
    -e NESSIE_MODEL_BASE_URL=http://127.0.0.1:9/v1 "$node_image" node --import tsx --test \
    test/db/knowledge-direct-page-share.test.ts > "$out/receipt-check.log" 2>&1
fi

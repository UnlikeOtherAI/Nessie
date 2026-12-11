#!/usr/bin/env bash
# Run from the worktree root, on Linux or WSL with the pinned warm installation.
set -euo pipefail
width=${1:-50}
[[ $width =~ ^([1-9][0-9]?|100)$ ]] || { echo "Usage: $0 [1..100]" >&2; exit 2; }
product=306835dc1b3dde6e9c6f98a96f9c1f415e5934d4
warm=${CHAT_WARM_CACHE:-"$HOME/service-recovery-goal-306-retry"}
gitcmd=git
if ! git rev-parse --git-dir >/dev/null 2>&1; then gitcmd=git.exe; fi
fixture=$("$gitcmd" rev-parse HEAD | tr -d '\r')
mkdir -p .artifacts
out=$(mktemp -d "$PWD/.artifacts/ordinary-chat-wide-XXXXXX")
mkdir "$out/raw" "$out/overlay"
echo "$out"
"$gitcmd" ls-tree -r "$product" -- api/src api/prisma worker/src packages api/package.json worker/package.json package.json pnpm-lock.yaml > "$out/product.tree"
python3 - "$warm" "$out/product.tree" <<'PY'
import hashlib, pathlib, sys
root = pathlib.Path(sys.argv[1])
for line in pathlib.Path(sys.argv[2]).read_text().splitlines():
    meta, name = line.split('\t', 1)
    if name.startswith('packages/') and not ('/src/' in name or name.endswith('/package.json')):
        continue
    data = (root / name).read_bytes()
    if hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest() != meta.split()[2]:
        raise SystemExit('Warm product source mismatch: ' + name)
PY
paths=(worker/test-harness worker/test/db/trigger-resource-fixture.ts api/test/fixtures/trigger-resource-api.ts scripts/agent-permissions)
"$gitcmd" archive "$fixture" "${paths[@]}" | tar -x -C "$out/overlay"
pg=pgvector/pgvector@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f
node=node@sha256:cc20f01f0ea153efb1ec65804424f45637920784bba93874171d228c386fcb5f
echo "product=$product fixture=$fixture postgres=$pg node=$node cpuset=${CHAT_CPUS:-default}" > "$out/prerequisites.txt"
(cd "$warm"; sha256sum -c - <<'PINS'
d9f8f2e18138bfdd415266fa04bc7403c452e09c9d171e4e1396262c49f34ec0  node_modules/.pnpm/lock.yaml
f4f6ca24cd82a161967302aa07055801da42cdee9c17f4480b834435dea65ded  node_modules/.prisma/client/index.js
c6efb9bc1a0ed88426e7cd1ccb8ef3fd544884cc64fec1ad95551fbe97e866ca  node_modules/.prisma/client/schema.prisma
17e2a92c5f1f70065b01c65d5ee9ac260839d4fc0ea78fdbb4db7b1155ccd32f  node_modules/tsx/dist/loader.mjs
PINS
) >> "$out/prerequisites.txt"
sha256sum "$out/product.tree" >> "$out/prerequisites.txt"
cpu=()
if [[ -n ${CHAT_CPUS:-} ]]; then cpu=(--cpuset-cpus="$CHAT_CPUS"); fi
db=$(docker run -d --rm --pull=never --network none "${cpu[@]}" --cpus=1 --memory=2g \
  --tmpfs /var/lib/postgresql/data:rw,size=1g -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=wide_template \
  "$pg" -c max_locks_per_transaction=256)
finish() {
  result=$?
  if [[ -n ${collector_pid:-} ]]; then
    kill "$collector_pid" 2>/dev/null || true
    wait "$collector_pid" 2>/dev/null || true
  fi
  docker stop "$db" >/dev/null
  (cd "$out" && find raw -type f -print0 | sort -z | xargs -0 -r sha256sum > raw.sha256)
  echo "exit=$result" >> "$out/prerequisites.txt"
}
trap finish EXIT
for i in {1..60}; do docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1; done
args=(--rm --pull=never --network "container:$db" "${cpu[@]}" --cpus=2 --memory=5g --read-only
  --tmpfs /tmp:rw,size=512m --tmpfs /root/.nessie:rw,size=128m -v "$warm:/app:ro" -v "$out/raw:/out"
  -e NODE_OPTIONS=--require=/app/scripts/agent-permissions/loopback-only.cjs)
for path in "${paths[@]}"; do args+=(-v "$out/overlay/$path:/app/$path:ro"); done
url='postgresql://postgres@127.0.0.1:5432'
docker run "${args[@]}" -w /app/api -e DATABASE_URL="$url/wide_template" "$node" \
  node /app/node_modules/prisma/build/index.js migrate deploy > "$out/migrate.log"
docker exec "$db" createdb -U postgres -T wide_template ordinary_chat_wide_test
database="$url/ordinary_chat_wide_test?connection_limit=12&pool_timeout=120"
testfile=ordinary-chat-wide.eval.mjs
probes=()
if [[ ${2:-} == variations ]]; then
  testfile=ordinary-chat-variations.eval.mjs
  mkdir "$out/raw/observer"
  docker exec -i "$db" psql -v ON_ERROR_STOP=1 -U postgres -d ordinary_chat_wide_test <<'SQL'
CREATE ROLE conversation_reader LOGIN;
ALTER ROLE conversation_reader SET default_transaction_read_only TO on;
GRANT SELECT ON runs,agent_trigger_deliveries,agent_triggers,independent_run_admission_receipts,
  thread_stream_events,tool_calls,task_events,knowledge_space_members TO conversation_reader;
SQL
  args+=(-e NESSIE_PRIVATE_MATRIX=1 -e NESSIE_CHAT_BULK_OBSERVER=1 -e NESSIE_CHAT_VARIATIONS=1
    -e NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER=1 -e NESSIE_PRIVATE_MATRIX_OBSERVER_DIR=/out/observer)
  for observer in private-matrix-observer observe-bulk-trigger-native observe-chat-physical-starts; do
    probes+=(--import "/app/scripts/agent-permissions/$observer.mjs")
  done
  python3 "$out/overlay/scripts/agent-permissions/collect-chat-steer-contributors.py" "$db" "$out/raw" > "$out/collector.log" &
  collector_pid=$!
fi
docker run "${args[@]}" -w /app/worker -e DATABASE_URL="$database" -e NESSIE_DB_URL="$database" \
  -e NESSIE_MODE=local -e NESSIE_DB_POOL_MAX=12 -e CHAT_WARM_CACHE=/app \
  -e ORDINARY_CHAT_PRODUCT="$product" -e ORDINARY_CHAT_FIXTURE="$fixture" \
  -e ORDINARY_CHAT_WIDTH="$width" -e ORDINARY_CHAT_OUTPUT=/out "$node" \
  timeout 18m node --max-old-space-size=4096 --import tsx --import /app/scripts/agent-permissions/register-workspace-source.mjs \
  "${probes[@]}" --test --test-isolation=none --test-concurrency=1 "test-harness/$testfile" > "$out/subject.tap" 2>&1
cat "$out/raw/summary.json"
if [[ -n ${collector_pid:-} ]]; then
  wait "$collector_pid"
  unset collector_pid
fi

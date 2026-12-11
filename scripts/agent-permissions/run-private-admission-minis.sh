#!/usr/bin/env bash
set -euo pipefail
warm=${NESSIE_WARM_CHECKOUT:?set the warmed explicit-launch checkout}
out=${1:?provide a new evidence directory}
inventory=${2:?provide the frozen 306835dc inventory}
selection=${3:?provide the frozen original selection}
echo "b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1  $inventory" | sha256sum --check --status
echo "84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c  $selection" | sha256sum --check --status
product=306835dc1b3dde6e9c6f98a96f9c1f415e5934d4
git -C "$warm" diff --quiet "$product" HEAD -- api/src api/prisma worker/src packages pnpm-lock.yaml
test "$(git -C "$warm" rev-parse HEAD)" = b52ed026177f92933bd0202178258e105c52e4c7
test -z "$(git -C "$warm" status --porcelain --untracked-files=no)"
cmp "$warm/node_modules/.pnpm/lock.yaml" "$warm/pnpm-lock.yaml"
mkdir "$out"
out=$(realpath "$out")
prefix="private-admission-$(date +%s)-$$"
pg="$prefix-db"
db=private_admission_batch_test
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:5432/$db?connection_limit=8&pool_timeout=60"
export NESSIE_DB_URL="$DATABASE_URL"
export NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=fixture
export NESSIE_ENCRYPTION_KEY_RING="{\"fixture\":\"$(openssl rand -hex 32)\"}"
nodebin=$(realpath "$(command -v node)")
image=$(docker image inspect node:24-bookworm --format '{{.Id}}')
control=(--cpuset-cpus 0,1 --cpus 2 --memory 3g)
docker run --pull never --detach --rm --name "$pg" --network none "${control[@]}" \
  -e POSTGRES_PASSWORD -e POSTGRES_DB="$db" pgvector/pgvector:pg16 > "$out/database-container"
cleanup() {
  if [[ -n "${fixture_pid:-}" ]] && kill -0 "$fixture_pid" 2>/dev/null; then
    docker rm -f "$prefix-fixture" >/dev/null 2>&1 || true
    wait "$fixture_pid" 2>/dev/null || true
  fi
  docker rm -f "$pg" >/dev/null 2>&1 || true
}
trap cleanup EXIT
until docker exec "$pg" pg_isready -q; do sleep 1; done
fixture=worker/test-harness/private-trigger-admission-batch.test.ts
mkdir "$out/harness" "$out/fixture"
git -C "$warm" archive "$product:worker/test-harness" | tar -x -C "$out/harness"
cp "$fixture" "$out/harness/"
driver=(docker run --pull never --rm "${control[@]}" --network "container:$pg" --workdir /src
  -v "$warm:/src:ro" -v "$out/harness:/src/worker/test-harness:ro" -v "$nodebin:/usr/local/bin/node:ro" -v "$out/fixture:/out"
  -e DATABASE_URL -e NESSIE_DB_URL -e NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION -e NESSIE_ENCRYPTION_KEY_RING
  -e NESSIE_TRIGGER_RESOURCE_EVIDENCE=/out -e NESSIE_TRIGGER_RESOURCE_MANUAL=1)
"${driver[@]}" "$image" node node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma > "$out/migration.log"
docker exec -i "$pg" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d "$db" <<'SQL'
CREATE ROLE admission_observer LOGIN;
ALTER ROLE admission_observer SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA public TO admission_observer;
GRANT SELECT ON agent_triggers,agent_trigger_deliveries,runs,independent_run_admission_receipts,
  thread_stream_events,queue_jobs,run_thread_pending_messages TO admission_observer;
SQL
guard=( -e NODE_OPTIONS=--require=/src/scripts/agent-permissions/loopback-only.cjs )
"${driver[@]}" "${guard[@]}" "$image" node --test scripts/agent-permissions/loopback-only.test.mjs > "$out/guard.tap"
"${driver[@]}" --name "$prefix-fixture" "${guard[@]}" "$image" node --import tsx --import ./scripts/agent-permissions/private-manual-http-observer.mjs \
  --test "$fixture" > "$out/fixture.tap" 2>&1 &
fixture_pid=$!
for phase in before calibration final; do
  until [[ -f "$out/fixture/$phase-ready.json" ]]; do
    if ! kill -0 "$fixture_pid" 2>/dev/null; then wait "$fixture_pid"; exit 1; fi
    sleep 0.25
  done
  docker exec -i "$pg" psql -XqAt -v ON_ERROR_STOP=1 -U admission_observer -d "$db" \
    < scripts/agent-permissions/private-admission-snapshot.sql > "$out/$phase-sql.json"
  if [[ "$phase" == before ]]; then (cd "$out" && sha256sum fixture/plan.json > plan.sha256); fi
  (cd "$out" && sha256sum --check --status plan.sha256)
  node scripts/agent-permissions/check-private-admission.mjs "$out" "$phase" "$inventory" "$selection" > "$out/$phase-check.json"
  touch "$out/fixture/$phase-ack"
done
wait "$fixture_pid"

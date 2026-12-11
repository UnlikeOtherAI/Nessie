#!/usr/bin/env bash
set -euo pipefail
# Run from the task checkout using Linux git, or from a git archive of its pushed fixture.
out=$(realpath -m "${1:?provide an unused evidence directory}")
rev=${2:?provide the archived fixture commit}
mode=${3:-original}
warm=${NESSIE_WARM_CHECKOUT:-/home/ondre/nessie-explicit-306835-be6a}
product=306835dc1b3dde6e9c6f98a96f9c1f415e5934d4
test "$(git -C "$warm" rev-parse HEAD)" = b52ed026177f92933bd0202178258e105c52e4c7
git -C "$warm" diff --quiet "$product" -- api/src api/prisma worker/src packages pnpm-lock.yaml
test -z "$(git -C "$warm" status --porcelain --untracked-files=no)"
cmp "$warm/pnpm-lock.yaml" "$warm/node_modules/.pnpm/lock.yaml"
mkdir "$out"
tar -xzf docs/testing/agent-permissions/306835dc-75-score-inputs.tar.gz -C "$out" fresh-replay/inventory.json
node scripts/agent-permissions/freeze-source-item.mjs "$out/fresh-replay/inventory.json" "$out/plan.json" "$rev" "$mode"
(cd "$out" && sha256sum plan.json > plan.sha256)
test "$(node -v)" = v24.23.0
pg=source-item-$$
image=$(docker image inspect node:24-bookworm --format '{{.Id}}')
pgimage=$(docker image inspect pgvector/pgvector:pg16 --format '{{.Id}}')
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export NESSIE_AUTH_SECRET=$(openssl rand -hex 32)
export NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=fixture
export NESSIE_ENCRYPTION_KEY_RING="{\"fixture\":\"$(openssl rand -hex 32)\"}"
control=(--cpuset-cpus "${NESSIE_ITEM_CPUS:-0,1}" --cpus 2 --memory 3g)
overlays=(api/test/disclosure-read-fixtures.ts api/test/fixtures/channel-policy-signed-api.ts
  worker/test-harness/channel-policy-route-evidence.eval.ts worker/test-harness/frozen-assigned-item.test.mjs)
mkdir "$out/harness"
git -C "$warm" archive "$product:worker/test-harness" | tar -x -C "$out/harness"
cp "${overlays[2]}" "${overlays[3]}" "$out/harness/"
mounts=(-v "$out/harness:/src/worker/test-harness:ro")
for file in "${overlays[@]:0:2}"; do mounts+=(-v "$PWD/$file:/src/$file:ro"); done
{
  echo "$rev $product $image $pgimage"
  git -C "$warm" rev-parse HEAD "$product^{tree}" "$product:pnpm-lock.yaml"
  sha256sum "${overlays[@]}" scripts/agent-permissions/{run-source-item.sh,freeze-source-item.mjs}
} > "$out/pins.txt"
docker run --pull never --rm -d --network none "${control[@]}" --name "$pg" -e POSTGRES_PASSWORD \
  -e POSTGRES_DB=nessie_channel_policy_evidence_test "$pgimage" > "$out/container"
trap 'docker rm -f "$pg" >/dev/null' EXIT
for ((i=0;i<90;i++)); do docker exec "$pg" pg_isready -q && break; sleep 1; done
pgcmd=(docker exec -i "$pg" psql -Xq -U postgres -v ON_ERROR_STOP=1)
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:5432/nessie_channel_policy_evidence_test?connection_limit=6&pool_timeout=60"
export NESSIE_DB_URL="$DATABASE_URL"
driver_out=$out
extra_mounts=()
halves=(policy item)
if [[ $mode = processor-entry ]]; then
  halves=(item)
  mkdir "$out"/{driver,release,observed}
  cp scripts/agent-permissions/observe-assigned-processor.mjs "$out/observed/"
  driver_out="$out/driver"
  cp "$out/plan.json" "$driver_out/plan.json"
  extra_mounts=(-v "$out/release:/release:ro" -v "$out/plan.json:/out/plan.json:ro")
fi
driver=(docker run --rm --pull never "${control[@]}" --network "container:$pg" -w /src -v "$warm:/src:ro"
  "${mounts[@]}" -v "$(realpath "$(command -v node)"):/usr/local/bin/node:ro" -v "$driver_out:/out" "${extra_mounts[@]}"
  -e DATABASE_URL -e NESSIE_DB_URL -e NESSIE_AUTH_SECRET -e NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION -e NESSIE_ENCRYPTION_KEY_RING)
"${driver[@]}" "$image" node node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma > "$out/migrations.log"
"${pgcmd[@]}" -d postgres <<'SQL'
CREATE DATABASE nested_resource_evidence_test WITH TEMPLATE nessie_channel_policy_evidence_test;
CREATE ROLE resource_reader LOGIN;
ALTER ROLE resource_reader SET default_transaction_read_only = on;
SQL
status=0
for half in "${halves[@]}"; do
  if [[ $half = policy ]]; then
    db=nessie_channel_policy_evidence_test
    fixture=worker/test-harness/channel-policy-route-evidence.eval.ts
  else
    db=nested_resource_evidence_test
    fixture=worker/test-harness/frozen-assigned-item.test.mjs
  fi
  export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:5432/$db?connection_limit=6&pool_timeout=60" NESSIE_DB_URL
  export NESSIE_DB_URL="$DATABASE_URL"
  export ADMISSION_OBSERVER_DATABASE_URL="postgresql://resource_reader@127.0.0.1:5432/$db"
  "${pgcmd[@]}" -d "$db" -c 'GRANT SELECT ON agent_triggers, agent_trigger_deliveries, runs, independent_run_admission_receipts, thread_stream_events, queue_jobs, run_thread_pending_messages, messages, message_reactions, task_set_attempts, task_set_items TO resource_reader;'
  (cd "$out" && sha256sum -c --status plan.sha256)
  rc=0
  if [[ $mode = processor-entry ]]; then
    # V8 and the observer communicate only over the disposable namespace's loopback.
    # No host port is published. The driver cannot write observer captures or releases.
    docker run --rm --pull never "${control[@]}" --network "container:$pg" \
      -v "$driver_out:/driver:ro" -v "$out/release:/release" -v "$out/observed:/observed" \
      -v "$PWD/scripts/agent-permissions/observe-assigned-processor.mjs:/observe.mjs:ro" \
      -v "$(realpath "$(command -v node)"):/usr/local/bin/node:ro" \
      "$image" node /observe.mjs > "$out/observer.log" 2>&1 &
    observer=$!
    "${driver[@]}" -e NESSIE_SOURCE_ITEM_PLAN=/out/plan.json -e NESSIE_ITEM_DEBUG_OBSERVER=1 \
      -e NESSIE_SOURCE_ITEM_HTTP_LOG=/out/item-http.jsonl \
      -e NODE_OPTIONS=--require=/src/scripts/agent-permissions/loopback-only.cjs \
      "$image" node --inspect=127.0.0.1:9229 --import tsx "$fixture" > "$out/item.tap" 2>&1 &
    fixture_pid=$!
    for ((i=0;i<2400;i++)); do
      [[ -e "$driver_out/calibrated.ready" ]] && break
      kill -0 "$fixture_pid" && kill -0 "$observer" || break
      sleep 0.1
    done
    if [[ -e "$driver_out/calibrated.ready" ]]; then
      docker exec -i "$pg" psql -XqAt -v ON_ERROR_STOP=1 -U resource_reader -d "$db" \
        < scripts/agent-permissions/private-admission-snapshot.sql > "$out/observed/calibration.tmp"
      mv "$out/observed/calibration.tmp" "$out/observed/item-first-start-sql.json"
    fi
    wait "$fixture_pid" || rc=$?
    wait "$observer" || rc=$?
    cp "$driver_out"/item-*.jsonl "$out/"
  else
  "${driver[@]}" -e ADMISSION_OBSERVER_DATABASE_URL -e NESSIE_SOURCE_ITEM_PLAN=/out/plan.json \
    -e NESSIE_SOURCE_ITEM_HTTP_LOG="/out/$half-http.jsonl" -e NESSIE_CHANNEL_POLICY_SOURCE_COMPARISON=1 \
    -e NESSIE_CHANNEL_POLICY_EVIDENCE=/out/policy -e NODE_OPTIONS=--require=/src/scripts/agent-permissions/loopback-only.cjs \
    "$image" node --import tsx --test "$fixture" > "$out/$half.tap" 2>&1 || rc=$?
  fi
  echo "$rc" > "$out/$half.exit"
  (( rc == 0 )) || status=1
  docker exec -i "$pg" psql -XqAt -v ON_ERROR_STOP=1 -U resource_reader -d "$db" \
    < scripts/agent-permissions/private-admission-snapshot.sql > "$out/$half-sql.json"
  docker exec -i "$pg" psql -XqAt -v ON_ERROR_STOP=1 -U resource_reader -d "$db" > "$out/$half-runs.json" <<'SQL'
SELECT coalesce(jsonb_agg(jsonb_build_object('run', r.id, 'started', r.started_at, 'thread', r.thread_id,
  'origin', r.authorization_origin, 'controller', r.task_set_controller_delivery_id,
  'item', a.item_id, 'attempt', a.id, 'set', i.task_set_id) ORDER BY r.id),'[]')
FROM runs r LEFT JOIN task_set_attempts a ON a.run_id = r.id LEFT JOIN task_set_items i ON i.id = a.item_id;
SQL
done
exit "$status"

#!/usr/bin/env bash
set -euo pipefail
out=$(realpath -m "${1:?provide an unused capture directory}")
rev=${2:?provide the candidate revision}
mode=${3:-healthy}
case "$mode" in healthy) retry=0 ;; retry) retry=1 ;; *) exit 2 ;; esac
gitcmd=${NESSIE_FIXTURE_GIT:-git}
base=306835dc1b3dde6e9c6f98a96f9c1f415e5934d4
warm=${NESSIE_WARM_CHECKOUT:-/home/ondre/nessie-explicit-306835-be6a}
test "$(git -C "$warm" rev-parse HEAD)" = b52ed026177f92933bd0202178258e105c52e4c7
git -C "$warm" diff --quiet "$base" -- api/src api/prisma worker/src packages pnpm-lock.yaml
test -z "$(git -C "$warm" status --porcelain --untracked-files=no)"
cmp "$warm/pnpm-lock.yaml" "$warm/node_modules/.pnpm/lock.yaml"
test "$(node -v)" = v24.23.0
rev=$("$gitcmd" rev-parse "$rev^{commit}")
"$gitcmd" diff --quiet "$base" "$rev" -- api/prisma packages pnpm-lock.yaml
"$gitcmd" diff --exit-code --diff-filter=D "$base" "$rev" -- api/src worker/src
mapfile -t changed < <("$gitcmd" diff --name-only "$base" "$rev" -- api/src worker/src | tr -d '\r')
fixture=worker/test-harness/channel-policy-route-evidence.test.ts
inputs=("${changed[@]}" "$fixture" api/test/disclosure-read-fixtures.ts api/test/fixtures/channel-policy-signed-api.ts)
mkdir "$out"
mkdir "$out/source"
"$gitcmd" archive "$rev" -- "${inputs[@]}" | tar -x -C "$out/source"
mkdir "$out/harness"
"$gitcmd" archive "$rev:worker/test-harness" | tar -x -C "$out/harness"
mounts=(-v "$out/harness:/src/worker/test-harness:ro")
for f in "${inputs[@]}"; do [[ "$f" != "$fixture" ]] || continue; mounts+=(-v "$out/source/$f:/src/$f:ro"); done
tar -xOf docs/testing/agent-permissions/306835dc-source-item.tar.gz raw/plan.json | node -e '
  const plan = JSON.parse(require("fs").readFileSync(0))
  plan.product = plan.fixtureRevision = process.argv[1]
  console.log(JSON.stringify(plan, null, 2))' "$rev" > "$out/plan.json"
(cd "$out" && sha256sum plan.json > plan.sha256)
image=$(docker image inspect node:24-bookworm --format '{{.Id}}')
pgimage=$(docker image inspect pgvector/pgvector:pg16 --format '{{.Id}}')
(cd "$out/source" && sha256sum "${inputs[@]}") > "$out/source.sha256"
echo "$rev $base $image $pgimage" > "$out/pins.txt"
cpus=(--cpus 2 --cpuset-cpus "${NESSIE_FIXTURE_CPUS:-0,1}" --memory 3g)
db=nessie_channel_policy_evidence_test
pg=channel-followup-$$
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export NESSIE_AUTH_SECRET=$(openssl rand -hex 32)
export NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=fixture
export NESSIE_ENCRYPTION_KEY_RING="{\"fixture\":\"$(openssl rand -hex 32)\"}"
docker run --rm --pull never -d --network none "${cpus[@]}" --name "$pg" -e POSTGRES_PASSWORD \
  -e POSTGRES_DB="$db" "$pgimage" > "$out/container"
trap 'docker rm -f "$pg" >/dev/null' EXIT
for ((i=0;i<90;i++)); do docker exec "$pg" pg_isready -q -U postgres && break; sleep 1; done
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:5432/$db?connection_limit=6&pool_timeout=60"
export NESSIE_DB_URL="$DATABASE_URL"
export ADMISSION_OBSERVER_DATABASE_URL="postgresql://resource_reader@127.0.0.1:5432/$db"
driver=(docker run --rm --pull never "${cpus[@]}" --network "container:$pg" -w /src -v "$warm:/src:ro"
  "${mounts[@]}" -v "$(realpath "$(command -v node)"):/usr/local/bin/node:ro" -v "$out:/out"
  -e DATABASE_URL -e NESSIE_DB_URL -e NESSIE_AUTH_SECRET -e NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION -e NESSIE_ENCRYPTION_KEY_RING)
"${driver[@]}" "$image" node node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma > "$out/migrations.log"
docker exec -i "$pg" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d "$db" <<'SQL'
CREATE ROLE resource_reader LOGIN;
ALTER ROLE resource_reader SET default_transaction_read_only = on;
GRANT SELECT ON agent_triggers, agent_trigger_deliveries, runs, independent_run_admission_receipts,
  thread_stream_events, queue_jobs, run_thread_pending_messages, messages, message_reactions TO resource_reader;
SQL
sql=(docker exec -i "$pg" psql -XqAt -v ON_ERROR_STOP=1 -U resource_reader -d "$db")
census=scripts/agent-permissions/private-admission-snapshot.sql
(
  until [[ -f "$out/policy/configured-calibration-source-comparison.json" || -f "$out/policy.exit" ]]; do sleep 0.1; done
  "${sql[@]}" < "$census" > "$out/calibration-sql.json"
) &
witness=$!
rc=0
"${driver[@]}" -e NESSIE_CHANNEL_POLICY_RETRY_PROBE="$retry" -e NESSIE_POLICY_PRODUCT_REVISION="$rev" \
  -e ADMISSION_OBSERVER_DATABASE_URL -e NESSIE_SOURCE_ITEM_PLAN=/out/plan.json \
  -e NESSIE_SOURCE_ITEM_HTTP_LOG=/out/policy-http.jsonl -e NESSIE_CHANNEL_POLICY_SOURCE_COMPARISON=1 \
  -e NESSIE_CHANNEL_POLICY_EVIDENCE=/out/policy -e NODE_OPTIONS=--require=/src/scripts/agent-permissions/loopback-only.cjs \
  "$image" node --import tsx --test "$fixture" > "$out/policy.tap" 2>&1 || rc=$?
echo "$rc" > "$out/policy.exit"
wait "$witness"
"${sql[@]}" < "$census" > "$out/policy-sql.json"
"${sql[@]}" > "$out/policy-runs.json" <<'SQL'
SELECT jsonb_agg(jsonb_build_object('run',id,'started',started_at,'thread',thread_id,'origin',authorization_origin)
  ORDER BY id) FROM runs;
SQL
exit "$rc"

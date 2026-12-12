#!/usr/bin/env bash
set -euo pipefail
out=$(realpath -m "${1:?provide fresh output path}")
warm=${NESSIE_WARM_CHECKOUT:?provide the pinned warm checkout}
mkdir -p "$(dirname "$out")"
product=306835dc1b3dde6e9c6f98a96f9c1f415e5934d4
test "$(git -C "$warm" rev-parse HEAD)" = b52ed026177f92933bd0202178258e105c52e4c7
git -C "$warm" diff --quiet "$product" -- api/src api/prisma worker/src packages pnpm-lock.yaml
cmp "$warm/pnpm-lock.yaml" "$warm/node_modules/.pnpm/lock.yaml"
mkdir "$out"
tar -xzf docs/testing/agent-permissions/306835dc-private-trigger-admission.tar.gz -C "$out" inventory.json
fixture=worker/test-harness/ordinary-mailbox-qualification.test.mjs
observer=scripts/agent-permissions/mailbox-provider-observer.mjs
guard=scripts/agent-permissions/loopback-only.cjs
pg="mailbox-qualification-$$-$RANDOM"
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:5432/mailbox_qualification_test?connection_limit=8&pool_timeout=60"
export NESSIE_DB_URL="$DATABASE_URL"
export NESSIE_AUTH_SECRET=$(openssl rand -hex 32)
export NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=fixture
export NESSIE_ENCRYPTION_KEY_RING="{\"fixture\":\"$(openssl rand -hex 32)\"}"
nodeImage=$(docker image inspect node:24-bookworm --format '{{.Id}}')
dbImage=$(docker image inspect pgvector/pgvector:pg16 --format '{{.Id}}')
test "$(node --version)" = v24.23.0
control=(--cpuset-cpus 0,1 --cpus 2 --memory 3g)
{
  git rev-parse HEAD
  git -C "$warm" rev-parse HEAD
  git rev-parse "$product^{tree}" "$product:pnpm-lock.yaml"
  sha256sum "$fixture" "$observer" "$guard" "$out/inventory.json"
  sha256sum "$warm/packages/team-admin/dist/connected-mail-core.js" "$warm/packages/comms-google/dist/gmail/mail-attachment.js"
  echo "$nodeImage $dbImage"
} > "$out/pins.txt"
docker run --rm -d "${control[@]}" --network none --name "$pg" -e POSTGRES_PASSWORD -e POSTGRES_DB=mailbox_qualification_test "$dbImage" > "$out/db-id"
trap 'docker rm -f "$pg" > /dev/null' EXIT
until docker exec "$pg" pg_isready -q; do sleep 0.5; done
mkdir "$out/harness" "$out/scripts"
git -C "$warm" archive "$product:worker/test-harness" | tar -x -C "$out/harness"
cp "$fixture" "$out/harness/"
cp "$observer" "$guard" "$out/scripts/"
driver=(docker run --rm "${control[@]}" --network "container:$pg" -w /src -v "$warm:/src:ro"
  -v "$out/harness:/src/worker/test-harness:ro" -v "$out/scripts:/src/scripts/agent-permissions:ro"
  -v "$(realpath "$(command -v node)"):/usr/local/bin/node:ro"
  -v "$out:/out" -e NESSIE_DB_URL -e DATABASE_URL -e NESSIE_AUTH_SECRET
  -e NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION -e NESSIE_ENCRYPTION_KEY_RING)
"${driver[@]}" "$nodeImage" node node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma > "$out/migrations.log"
sql=(docker exec -i "$pg" psql -XqAt -v ON_ERROR_STOP=1 -d mailbox_qualification_test)
"${sql[@]}" -U postgres <<'SQL'
CREATE ROLE mailbox_observer LOGIN;
ALTER ROLE mailbox_observer SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA public TO mailbox_observer;
GRANT SELECT ON agent_triggers,agent_trigger_deliveries,runs,independent_run_admission_receipts,
  thread_stream_events,queue_jobs,run_thread_pending_messages,tool_calls,comms_connections,comms_events,
  comms_sync_jobs,organization_members TO mailbox_observer;
SQL
snapshot() {
  "${sql[@]}" -U mailbox_observer < scripts/agent-permissions/private-admission-snapshot.sql > "$out/$1-lineage.json"
  "${sql[@]}" -U mailbox_observer > "$out/$1-effects.json" <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT jsonb_build_object('role',current_user,'at',statement_timestamp(),'tools',(
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'run',run_id,'name',tool_name,
   'success',success,'output',output_preview) ORDER BY started_at),'[]') FROM tool_calls),
 'accounts',(SELECT jsonb_agg(jsonb_build_object('id',id,'owner',owner_user_id,'team',team_id,'status',status))
 FROM comms_connections),'topics',(SELECT jsonb_object_agg(topic,n) FROM (SELECT topic,count(*) n FROM queue_jobs GROUP BY topic) q),
 'syncJobs',(SELECT count(*) FROM comms_sync_jobs),'mailEvents',(SELECT count(*) FROM comms_events),
 'members',(SELECT jsonb_agg(jsonb_build_object('user',user_id,'role',role)) FROM organization_members));
COMMIT;
SQL
}
snapshot before
status=0
"${driver[@]}" -e NODE_OPTIONS=--require=/src/$guard "$nodeImage" node --import tsx --import "./$observer" --test "$fixture" > "$out/batch.tap" 2>&1 &
driverPid=$!
while [[ ! -f "$out/connected.ready" ]] && kill -0 "$driverPid" 2>/dev/null; do sleep 0.5; done
if [[ -f "$out/connected.ready" ]]; then
  snapshot connected
  "${sql[@]}" -U mailbox_observer -c "SELECT jsonb_build_object('at',statement_timestamp(),
    'active', count(*) filter(where status='active'), 'disconnected', count(*) filter(where status='disconnected'))
    FROM comms_connections" > "$out/connected-accounts.json"
  touch "$out/connected.observed"
fi
wait "$driverPid" || status=$?
snapshot final
echo "$status" > "$out/batch.exit"
if [[ "$status" != 0 ]]; then exit "$status"; fi
reconciled=0
node scripts/agent-permissions/reconcile-ordinary-mailbox.mjs "$out" > "$out/report.json" || reconciled=$?
echo "$reconciled" > "$out/normalize.exit"
# A valid positive control still has no denied worker comparison. Its verdict is OPEN (2).
test "$reconciled" = 2
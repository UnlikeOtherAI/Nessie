#!/usr/bin/env bash
set -euo pipefail
product=306835dc1b3dde6e9c6f98a96f9c1f415e5934d4
warm=${MEMBER_PAGE_WARM:-"$HOME/service-recovery-goal-306-retry"}
gitcmd=git
command -v git.exe >/dev/null && gitcmd=git.exe
fixture=$("$gitcmd" rev-parse HEAD | tr -d '\r')
mkdir -p .artifacts
out=$(mktemp -d "$PWD/.artifacts/member-page-XXXXXX")
mkdir "$out/raw" "$out/overlay"
echo "$out"
"$gitcmd" ls-tree -r "$product" -- api/src api/prisma worker/src packages pnpm-lock.yaml > "$out/tree"
python3 - "$warm" "$out/tree" <<'PY'
import hashlib, pathlib, sys
root = pathlib.Path(sys.argv[1])
for line in pathlib.Path(sys.argv[2]).read_text().splitlines():
    meta, name = line.split('\t', 1)
    if name.startswith('packages/') and not ('/src/' in name or name.endswith('/package.json')):
        continue
    data = (root / name).read_bytes()
    assert hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest() == meta.split()[2], name
PY
"$gitcmd" archive "$fixture" worker/test-harness api/test/fixtures/trigger-resource-api.ts worker/test/db/trigger-resource-fixture.ts scripts/agent-permissions | tar -x -C "$out/overlay"
db=$(docker run -d --rm --pull=never --network none --cpus=1 --memory=2g --tmpfs /var/lib/postgresql/data:rw,size=1g \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=member_page_test \
  pgvector/pgvector@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f -c max_locks_per_transaction=256)
trap 'docker stop "$db" >/dev/null' EXIT
for i in {1..60}; do docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1; done
args=(--rm --pull=never --cpus=2 --memory=5g --network "container:$db" --read-only --tmpfs /tmp:rw,size=512m
  --tmpfs /root/.nessie:rw,size=128m -v "$warm:/app:ro" -v "$out/raw:/out"
  -e 'DATABASE_URL=postgresql://postgres@127.0.0.1:5432/member_page_test?connection_limit=12&pool_timeout=120'
  -e NODE_OPTIONS=--require=/app/scripts/agent-permissions/loopback-only.cjs)
for path in worker/test-harness worker/test/db/trigger-resource-fixture.ts api/test/fixtures/trigger-resource-api.ts scripts/agent-permissions; do
  args+=(-v "$out/overlay/$path:/app/$path:ro")
done
image=node@sha256:cc20f01f0ea153efb1ec65804424f45637920784bba93874171d228c386fcb5f
docker run "${args[@]}" -w /app/api "$image" node /app/node_modules/prisma/build/index.js migrate deploy > "$out/migrate.log"
docker exec -i "$db" psql -U postgres -d member_page_test -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE member_page_observer LOGIN NOINHERIT NOSUPERUSER;
ALTER ROLE member_page_observer SET default_transaction_read_only TO on;
GRANT SELECT ON runs,threads,channels,independent_run_admission_receipts,thread_stream_events,team_members,
  knowledge_space_members,knowledge_pages,knowledge_page_versions TO member_page_observer;
SQL
docker run "${args[@]}" -w /app/worker -e MEMBER_PAGE_FIXTURE="$fixture" -e MEMBER_PAGE_OUTPUT=/out \
  -e NESSIE_PRIVATE_MATRIX=1 -e NESSIE_PRIVATE_MATRIX_OBSERVER_DIR=/out -e NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER=1 \
  -e NESSIE_CHAT_BULK_OBSERVER=1 -e NESSIE_EXPLICIT_PROSPECTIVE_PAGES=1 -e NESSIE_EXPLICIT_EVIDENCE=/out \
  "$image" node --import /app/scripts/agent-permissions/private-matrix-observer.mjs --import tsx \
  --import /app/scripts/agent-permissions/observe-chat-physical-starts.mjs \
  --import /app/scripts/agent-permissions/observe-worker-page-reader.mjs \
  --import /app/scripts/agent-permissions/observe-member-page.mjs --test test-harness/member-page-read.eval.mjs > "$out/raw/subject.log" 2>&1

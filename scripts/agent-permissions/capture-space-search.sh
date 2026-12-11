#!/usr/bin/env bash
# Run in the prepared measurement checkout with its fresh, migrated fixture database.
set -euo pipefail
: "${DATABASE_URL:?set the disposable loopback Prisma connection}"
: "${SPACE_SEARCH_PG_CONTAINER:?set the dedicated pgvector fixture container ID}"
: "${SPACE_SEARCH_OUTPUT:?set a fresh absolute output directory}"
[[ "$SPACE_SEARCH_OUTPUT" = /* ]]
product=769a489c5874caf14840c94df25a39d730612c44
fixture=8225b03cda1d6b5ccf44a3fd016b27a2f5e5e6ee
test "$(git rev-parse 'HEAD^{tree}')" = "$product"
git diff --quiet HEAD -- . ':(exclude)worker/test/db/trigger-resource-fixture.ts'
git -C executor diff --quiet HEAD
test "$(git -C executor rev-parse HEAD)" = "$(git rev-parse HEAD:executor)"
for file in worker/test/db/trigger-resource-fixture.ts worker/test-harness/space-search-acceptance.test.mjs \
    scripts/agent-permissions/observe-space-search.mjs; do
  test "$(git hash-object --path="$file" "$file")" = "$(git rev-parse "$fixture:$file")"
done
mkdir "$SPACE_SEARCH_OUTPUT"
guard="$(pwd)/scripts/agent-permissions/loopback-only.cjs"
export NODE_OPTIONS="--require=\"$guard\"" SPACE_SEARCH_CASES=52
export NESSIE_DB_POOL_MAX=12 RAYON_NUM_THREADS=2 UV_THREADPOOL_SIZE=2
driver=(node --max-old-space-size=3072 --import tsx --import ./scripts/agent-permissions/observe-space-search.mjs
  --test worker/test-harness/space-search-acceptance.test.mjs)
# Limit the local Node driver on Linux. The database has its own container quota.
taskset -c "${SPACE_SEARCH_CPUS:-0,1}" "${driver[@]}" > "$SPACE_SEARCH_OUTPUT/batch.tap" 2>&1 &
driver_pid=$!
sql=(docker exec -i "$SPACE_SEARCH_PG_CONTAINER" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d space_search_acceptance_test)
while kill -0 "$driver_pid" 2>/dev/null; do
  "${sql[@]}" < scripts/agent-permissions/snapshot-space-search.sql > "$SPACE_SEARCH_OUTPUT/snapshot.tmp"
  if node -e 'const fs=require("node:fs");process.exit(JSON.parse(fs.readFileSync(process.argv[1])).rows.length===52?0:1)' "$SPACE_SEARCH_OUTPUT/snapshot.tmp"; then
    mv "$SPACE_SEARCH_OUTPUT/snapshot.tmp" "$SPACE_SEARCH_OUTPUT/database.json"
    break
  fi
  sleep 1
done
wait "$driver_pid"
test -s "$SPACE_SEARCH_OUTPUT/database.json"
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
const path = file => join(process.env.SPACE_SEARCH_OUTPUT, file)
const read = file => JSON.parse(readFileSync(path(file)))
const evidence = { ...read('receipts.json'), database: read('database.json') }
writeFileSync(path('space-search.json.gz'), gzipSync(JSON.stringify(evidence) + '\n', { level: 9 }), { flag: 'wx' })
JS
node scripts/agent-permissions/verify-space-search.mjs "$SPACE_SEARCH_OUTPUT/space-search.json.gz"

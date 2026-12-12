#!/usr/bin/env bash
# Tune an ephemeral CI Postgres container (running on tmpfs) for maximum
# throughput. Never use against a durable database.
set -euo pipefail

db_url=${1:?DATABASE_URL required}
db_name=${2:-nessie_test}

psql "$db_url" -v ON_ERROR_STOP=1 <<SQL
ALTER SYSTEM SET fsync = off;
ALTER SYSTEM SET full_page_writes = off;
ALTER SYSTEM SET synchronous_commit = off;
ALTER SYSTEM SET checkpoint_timeout = '1h';
SELECT pg_reload_conf();
ALTER DATABASE "${db_name}" SET jit = off;
ALTER DATABASE "${db_name}" SET synchronous_commit = off;
SQL

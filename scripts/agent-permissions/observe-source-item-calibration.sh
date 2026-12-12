#!/usr/bin/env bash
set -euo pipefail
out=${1:?measured packet}
pg=$(cat "$out/container")
[[ "$pg" =~ ^[a-f0-9]{64}$ ]]
for half in policy item; do
  case $half in policy) db=nessie_channel_policy_evidence_test ;; item) db=nested_resource_evidence_test ;; esac
  # A later snapshot remains distinguishable if the collector attached after calibration.
  sql=(docker exec -i "$pg" psql -XqAt -v ON_ERROR_STOP=1 -U resource_reader -d "$db")
  for ((i=0;i<600;i++)); do
    [[ ! -f "$out/$half.exit" ]] || break
    if [[ "$("${sql[@]}" -c 'SELECT count(*) FROM runs WHERE started_at IS NOT NULL' 2>/dev/null || true)" =~ ^[1-9] ]]; then
      "${sql[@]}" < scripts/agent-permissions/private-admission-snapshot.sql > "$out/$half-first-start-sql.json"
      break
    fi
    sleep 0.5
  done
done

-- Index per-ticket Nessie ledger lookups by task without blocking writes.
CREATE INDEX CONCURRENTLY IF NOT EXISTS token_ledger_events_org_task_idx
  ON token_ledger_events (organization_id, task_id)
  WHERE task_id IS NOT NULL;

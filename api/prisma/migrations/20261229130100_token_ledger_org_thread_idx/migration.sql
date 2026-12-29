-- Index per-ticket Nessie ledger lookups by thread without blocking writes.
CREATE INDEX CONCURRENTLY IF NOT EXISTS token_ledger_events_org_thread_idx
  ON token_ledger_events (organization_id, thread_id)
  WHERE thread_id IS NOT NULL;

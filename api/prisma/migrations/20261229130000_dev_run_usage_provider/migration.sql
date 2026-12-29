-- Track the executed T3 provider driver per coding run and speed up per-ticket
-- Nessie ledger lookups (differentiating customer-billed vs local/subscription inference).
ALTER TABLE dev_run_usage
  ADD COLUMN IF NOT EXISTS provider text;

CREATE INDEX IF NOT EXISTS token_ledger_events_org_thread_idx
  ON token_ledger_events (organization_id, thread_id)
  WHERE thread_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS token_ledger_events_org_task_idx
  ON token_ledger_events (organization_id, task_id)
  WHERE task_id IS NOT NULL;

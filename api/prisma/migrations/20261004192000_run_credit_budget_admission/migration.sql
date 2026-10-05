-- A batched pending message retains the exact cap and manager assertion that
-- authorised its admission. These fields never replace the immutable run
-- owner captured when run.execute is queued.
ALTER TABLE run_thread_pending_messages
  ADD COLUMN credit_budget_intent JSONB,
  ADD COLUMN credit_budget_authorizer_context JSONB;

-- Active/recent run lookup per agent ordered newest first (agent status,
-- personal assistant state, and fleet snapshot endpoints).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "runs_agent_status_created_at_idx"
  ON "runs"("agent_id", "status", "created_at" DESC);

-- Wall-clock stamps the orchestrator writes when it creates a run, read only
-- by the worker's `run.stages` timing record. Nullable: runs created any other
-- way, and every existing run, have none.
ALTER TABLE "runs" ADD COLUMN "decide_claimed_at" TIMESTAMP(3),
  ADD COLUMN "decided_at" TIMESTAMP(3);

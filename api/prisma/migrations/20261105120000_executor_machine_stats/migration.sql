-- The computer's own load, as its daemon last reported it on a heartbeat.
-- NULL means it has never said, which is never read as idle.
ALTER TABLE "executors" ADD COLUMN "machine_stats" JSONB;
ALTER TABLE "executors" ADD COLUMN "machine_stats_observed_at" TIMESTAMP(3);

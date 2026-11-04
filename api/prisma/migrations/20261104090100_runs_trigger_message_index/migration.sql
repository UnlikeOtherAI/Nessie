-- The run a message triggered: an agent's Communications list finds the run
-- that answered a mailbox exchange from that exchange's own kickoff message,
-- one probe per exchange instead of every run of the agent in the thread.
-- Partial, so the many runs no message started stay out of it.
--
-- `runs` is large and live during ordinary rolling deploys: CONCURRENTLY, in a
-- migration of its own because it cannot share Prisma's migration transaction.
-- Additive and unread by the previous release.
CREATE INDEX CONCURRENTLY "runs_trigger_message_idx"
  ON "runs" ("trigger_message_id")
  WHERE "trigger_message_id" IS NOT NULL;

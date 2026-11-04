-- Each listed agent's latest run, newest first (`mapEntitledAgentRecords` in
-- `@nessie/team-admin`): one `LIMIT 1` probe per agent instead of every run the
-- agent ever had. `runs` is large and live during ordinary rolling deploys:
-- CONCURRENTLY, in a migration of its own because it cannot share Prisma's
-- migration transaction. Additive and unread by the previous release.
CREATE INDEX CONCURRENTLY "runs_agent_id_created_at_idx"
  ON "runs" ("agent_id", "created_at" DESC);

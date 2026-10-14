-- Preserve every status/template/schedule; scope the manual-active constraint
-- to its actual team. Legacy NULL provenance remains owner-private and has
-- its own one-active constraint, without guessing or assigning a team.
BEGIN;
DROP INDEX "user_statuses_one_active_manual_idx";
CREATE UNIQUE INDEX "user_statuses_one_active_manual_team_idx"
  ON "user_statuses" ("organization_id", "user_id", "team_id")
  WHERE "is_active" AND "team_id" IS NOT NULL;
CREATE UNIQUE INDEX "user_statuses_one_active_manual_legacy_idx"
  ON "user_statuses" ("organization_id", "user_id")
  WHERE "is_active" AND "team_id" IS NULL;
COMMIT;

-- A resource lock belongs to the team it was taken in: it conflicts, lists and
-- releases there alone (docs/standards/team-model.md). Locks are short-lived
-- leases; existing ones are test data and are dropped.
DELETE FROM "resource_locks";

ALTER TABLE "resource_locks" ADD COLUMN "team_id" UUID NOT NULL;

CREATE INDEX "resource_locks_organization_id_team_id_resource_path_idx"
  ON "resource_locks"("organization_id", "team_id", "resource_path");

ALTER TABLE "resource_locks" ADD CONSTRAINT "resource_locks_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

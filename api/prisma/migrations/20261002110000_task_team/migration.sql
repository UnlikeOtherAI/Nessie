-- A projectless ticket belongs to its creator's selected team
-- (docs/standards/team-model.md → "The team is the data boundary").

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "team_id" UUID;

-- CreateIndex
CREATE INDEX "tasks_team_id_idx" ON "tasks"("team_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A projectless ticket that no run places in a team is in its organisation's
-- home team: the oldest non-system UOA-bound team, else the oldest
-- non-system team (the same home `20261002090000_project_team_backfill` uses).
WITH home AS (
  SELECT DISTINCT ON (tp.organization_id) tp.organization_id, t.id AS team_id
  FROM "teams" t
  JOIN "projects" tp ON tp.id = t.project_id
  WHERE t.system_managed = false
  ORDER BY tp.organization_id, (t.external_team_id IS NULL), t.created_at, t.id
)
UPDATE "tasks" k
SET team_id = home.team_id
FROM home
WHERE k.organization_id = home.organization_id
  AND k.project_id IS NULL
  AND k.run_id IS NULL
  AND k.team_id IS NULL;

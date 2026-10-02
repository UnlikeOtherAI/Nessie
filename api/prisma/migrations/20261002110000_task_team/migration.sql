-- A projectless ticket belongs to its creator's selected team
-- (docs/standards/team-model.md → "The team is the data boundary").

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "team_id" UUID;

-- CreateIndex
CREATE INDEX "tasks_team_id_idx" ON "tasks"("team_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

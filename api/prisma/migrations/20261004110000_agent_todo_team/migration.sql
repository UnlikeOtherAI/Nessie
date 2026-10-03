-- An agent's to-dos and to-do templates belong to a team
-- (docs/standards/team-model.md). Existing rows are test data: each takes its
-- agent's team, else its thread's room team, else its principal's earliest
-- real team in the organisation; a row with none is removed.
ALTER TABLE "agent_todo_templates" ADD COLUMN "team_id" UUID;
ALTER TABLE "agent_todos" ADD COLUMN "team_id" UUID;

UPDATE "agent_todo_templates" AS tt
SET "team_id" = COALESCE(
  (SELECT a."team_id" FROM "agents" a WHERE a."id" = tt."agent_id"),
  (SELECT tm."team_id"
     FROM "team_members" tm
     JOIN "teams" t ON t."id" = tm."team_id"
     JOIN "projects" p ON p."id" = t."project_id"
    WHERE tm."user_id" = tt."principal_user_id"
      AND p."organization_id" = tt."organization_id"
      AND t."system_managed" = false
    ORDER BY t."created_at", t."id"
    LIMIT 1)
);

UPDATE "agent_todos" AS td
SET "team_id" = COALESCE(
  (SELECT a."team_id" FROM "agents" a WHERE a."id" = td."agent_id"),
  (SELECT p."team_id"
     FROM "threads" th
     JOIN "channels" c ON c."id" = th."channel_id"
     JOIN "projects" p ON p."id" = c."project_id"
    WHERE th."id" = td."thread_id"),
  (SELECT tm."team_id"
     FROM "team_members" tm
     JOIN "teams" t ON t."id" = tm."team_id"
     JOIN "projects" p ON p."id" = t."project_id"
    WHERE tm."user_id" = td."principal_user_id"
      AND p."organization_id" = td."organization_id"
      AND t."system_managed" = false
    ORDER BY t."created_at", t."id"
    LIMIT 1)
);

DELETE FROM "agent_todos"
WHERE "team_id" IS NULL
   OR "template_id" IN (SELECT "id" FROM "agent_todo_templates" WHERE "team_id" IS NULL);
DELETE FROM "agent_todo_templates" WHERE "team_id" IS NULL;

ALTER TABLE "agent_todo_templates" ALTER COLUMN "team_id" SET NOT NULL;
ALTER TABLE "agent_todos" ALTER COLUMN "team_id" SET NOT NULL;

CREATE INDEX "agent_todo_templates_team_id_agent_id_idx" ON "agent_todo_templates"("team_id", "agent_id");
CREATE INDEX "agent_todos_team_id_agent_id_idx" ON "agent_todos"("team_id", "agent_id");

ALTER TABLE "agent_todo_templates" ADD CONSTRAINT "agent_todo_templates_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_todos" ADD CONSTRAINT "agent_todos_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

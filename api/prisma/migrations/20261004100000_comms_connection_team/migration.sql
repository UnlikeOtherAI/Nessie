-- A person's provider account (Google, Microsoft, Slack) belongs to the team it
-- was connected in (docs/standards/team-model.md). Existing rows are test data:
-- each goes to its owner's earliest real team in the organisation, and a row
-- whose owner is in no team is removed.
ALTER TABLE "comms_connections" ADD COLUMN "team_id" UUID;

UPDATE "comms_connections" AS c
SET "team_id" = (
  SELECT tm."team_id"
  FROM "team_members" tm
  JOIN "teams" t ON t."id" = tm."team_id"
  JOIN "projects" p ON p."id" = t."project_id"
  WHERE tm."user_id" = c."owner_user_id"
    AND p."organization_id" = c."organization_id"
    AND t."system_managed" = false
  ORDER BY t."created_at", t."id"
  LIMIT 1
);

DELETE FROM "comms_connections" WHERE "team_id" IS NULL;

ALTER TABLE "comms_connections" ALTER COLUMN "team_id" SET NOT NULL;

DROP INDEX "comms_connections_organization_id_owner_user_id_provider_ext_ke";

CREATE UNIQUE INDEX "comms_connections_organization_id_team_id_owner_user_id_pro_key"
  ON "comms_connections"("organization_id", "team_id", "owner_user_id", "provider", "external_tenant_id", "external_user_id");

CREATE INDEX "comms_connections_team_id_owner_user_id_idx" ON "comms_connections"("team_id", "owner_user_id");

ALTER TABLE "comms_connections" ADD CONSTRAINT "comms_connections_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

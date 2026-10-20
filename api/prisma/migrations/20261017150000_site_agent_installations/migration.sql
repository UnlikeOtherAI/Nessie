-- A site installation owns one team agent. These records are drafts until UOA
-- can authorize a subscription for this exact installation; this migration
-- does not introduce a browser credential or paid entitlement.
CREATE TABLE "site_agent_installations" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "public_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "frontend_origin" TEXT NOT NULL,
  "instructions" TEXT NOT NULL DEFAULT '',
  "state" TEXT NOT NULL DEFAULT 'draft',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "site_agent_installations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "site_agent_installations_state_check"
    CHECK ("state" IN ('draft', 'deleting', 'deleted')),
  CONSTRAINT "site_agent_installations_deleted_check"
    CHECK (("state" = 'deleted') = ("deleted_at" IS NOT NULL))
);

CREATE UNIQUE INDEX "site_agent_installations_agent_id_key"
  ON "site_agent_installations"("agent_id");
CREATE UNIQUE INDEX "site_agent_installations_public_id_key"
  ON "site_agent_installations"("public_id");
CREATE INDEX "site_agent_installations_organization_id_team_id_state_idx"
  ON "site_agent_installations"("organization_id", "team_id", "state");

ALTER TABLE "site_agent_installations" ADD CONSTRAINT "site_agent_installations_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_agent_installations" ADD CONSTRAINT "site_agent_installations_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_agent_installations" ADD CONSTRAINT "site_agent_installations_organization_id_agent_id_fkey"
  FOREIGN KEY ("organization_id", "agent_id") REFERENCES "agents"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

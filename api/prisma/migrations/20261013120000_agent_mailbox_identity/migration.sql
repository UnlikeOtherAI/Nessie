ALTER TABLE "agent_mailboxes" ADD COLUMN "team_id" UUID,
  ADD COLUMN "principal_user_id" UUID,
  ADD COLUMN "enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "can_send" BOOLEAN NOT NULL DEFAULT false;

UPDATE "agent_mailboxes" m SET "team_id" = p."team_id"
  FROM "channels" c JOIN "projects" p ON p."id" = c."project_id"
  WHERE c."id" = m."channel_id";
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "agent_mailboxes" WHERE "team_id" IS NULL) THEN
    RAISE EXCEPTION 'Mailbox migration requires explicit team remediation for mailbox rows with no project team';
  END IF;
END $$;
ALTER TABLE "agent_mailboxes" ALTER COLUMN "team_id" SET NOT NULL;
DROP INDEX "agent_mailboxes_agent_id_key";
CREATE UNIQUE INDEX "agent_mailboxes_identity_key" ON "agent_mailboxes"
  ("agent_id", "team_id", COALESCE("principal_user_id", '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX "agent_mailboxes_agent_id_team_id_principal_user_id_idx"
  ON "agent_mailboxes" ("agent_id", "team_id", "principal_user_id");
ALTER TABLE "agent_mailboxes" ADD CONSTRAINT "agent_mailboxes_capabilities_check"
  CHECK (NOT "can_send" OR "enabled");
CREATE TABLE "personal_assistant_mail_assignments" (
  "id" UUID NOT NULL PRIMARY KEY,
  "organization_id" UUID NOT NULL,
  "principal_ref" TEXT NOT NULL,
  "base_label" TEXT NOT NULL,
  "collision" INTEGER NOT NULL CHECK ("collision" > 0),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "personal_assistant_mail_assignments_organization_id_principal_ref_key"
  ON "personal_assistant_mail_assignments" ("organization_id", "principal_ref");
CREATE UNIQUE INDEX "personal_assistant_mail_assignments_organization_id_base_label_collision_key"
  ON "personal_assistant_mail_assignments" ("organization_id", "base_label", "collision");

-- Diagnose historical collisions; never rename a person's agent to install a constraint.
DO $$ DECLARE conflicts TEXT; BEGIN
  SELECT string_agg(grouped.ids, '; ') INTO conflicts FROM (
    SELECT string_agg("id"::text, ', ' ORDER BY "id") AS ids FROM "agents"
    WHERE "deleted_at" IS NULL AND "parent_agent_id" IS NULL
      AND NOT "system_managed" AND "team_id" IS NOT NULL
    GROUP BY "team_id", lower(normalize(btrim("name"), NFKC)) HAVING count(*) > 1
  ) grouped;
  IF conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Agent name collisions require explicit remediation (agent ids): %', conflicts;
  END IF;
END $$;
CREATE UNIQUE INDEX "agents_team_normalized_name_key" ON "agents"
  ("team_id", lower(normalize(btrim("name"), NFKC)))
  WHERE "deleted_at" IS NULL AND "parent_agent_id" IS NULL AND NOT "system_managed";

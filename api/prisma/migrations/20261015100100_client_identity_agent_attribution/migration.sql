ALTER TABLE "comms_contact_identity_assignments"
  ALTER COLUMN "actor_user_id" DROP NOT NULL,
  ADD COLUMN "actor_agent_id" UUID,
  ADD COLUMN "sponsor_user_id" UUID,
  ADD COLUMN "provider" "CommsCrmProvider",
  ADD CONSTRAINT "comms_contact_identity_assignments_provider_check" CHECK (
    ("kind" IS NULL AND "provider" IS NULL)
    OR ("kind" IS NOT NULL AND "provider" IS NOT NULL)
  ),
  ADD CONSTRAINT "comms_contact_identity_assignments_actor_check" CHECK (
    ("actor_user_id" IS NOT NULL AND "actor_agent_id" IS NULL AND "sponsor_user_id" IS NULL)
    OR ("actor_user_id" IS NULL AND "actor_agent_id" IS NOT NULL AND "sponsor_user_id" IS NOT NULL)
  );

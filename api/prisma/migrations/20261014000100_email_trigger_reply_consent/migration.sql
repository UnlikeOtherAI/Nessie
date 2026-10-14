CREATE TABLE "email_trigger_reply_consents" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL,
  "trigger_id" UUID NOT NULL,
  "scope" JSONB NOT NULL,
  "scope_hash" TEXT NOT NULL,
  "approved_at" TIMESTAMP(3),
  "expires_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "email_trigger_reply_consents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "email_trigger_reply_consents_trigger_id_fkey" FOREIGN KEY ("trigger_id")
    REFERENCES "agent_triggers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "email_trigger_reply_consents_scope_version" CHECK (COALESCE("scope"->>'version' = '1', false))
);
CREATE INDEX "email_trigger_reply_consents_organization_id_owner_user_id_trigger_id_idx"
  ON "email_trigger_reply_consents"("organization_id", "owner_user_id", "trigger_id");
CREATE UNIQUE INDEX "email_trigger_reply_consents_one_active"
  ON "email_trigger_reply_consents"("trigger_id")
  WHERE "approved_at" IS NOT NULL AND "revoked_at" IS NULL;

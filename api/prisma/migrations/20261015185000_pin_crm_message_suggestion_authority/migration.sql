ALTER TABLE "comms_crm_message_suggestions"
  ADD COLUMN "authority_id" UUID,
  ADD COLUMN "authority_provider" "CommsCrmProvider",
  ADD COLUMN "authority_connection_ref" TEXT,
  ADD COLUMN "authority_provider_account_id" TEXT,
  ADD COLUMN "superseded_at" TIMESTAMP(3),
  ADD COLUMN "target_kind" TEXT;
ALTER TABLE "comms_crm_message_suggestions" ADD CONSTRAINT "comms_crm_suggestion_target_kind_check"
  CHECK ("target_kind" IS NULL OR "target_kind" IN ('person', 'business'));

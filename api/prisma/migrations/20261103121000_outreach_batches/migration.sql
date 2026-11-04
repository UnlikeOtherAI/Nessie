-- Outreach: message templates and their variants, batches with the renderings
-- an approver saw, the delivery record of who each was sent to, the append-only
-- send authority and the team's settings (docs/standards/outreach.md).

CREATE TABLE "message_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "merge_fields" JSONB NOT NULL DEFAULT '[]',
    "default_language" TEXT NOT NULL,
    "created_by_user_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "message_template_variants" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "approval_state" TEXT NOT NULL DEFAULT 'not_required',
    "provider_template_id" TEXT,
    "provider_category" TEXT,
    "parameter_order" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "submitted_at" TIMESTAMP(3),
    "decided_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "message_template_variants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outreach_batches" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "template_id" UUID,
    "source_language" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL DEFAULT '',
    "translate" BOOLEAN NOT NULL DEFAULT false,
    "fields" JSONB NOT NULL DEFAULT '{}',
    "audience" JSONB NOT NULL,
    "audience_state" TEXT NOT NULL DEFAULT 'none',
    "audience_progress" JSONB,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "scheduled_for" TIMESTAMP(3),
    "created_by_user_id" UUID,
    "proposed_by_agent_id" UUID,
    "proposed_in_run_id" UUID,
    "approval_id" UUID,
    "approved_by_user_id" UUID,
    "current_authority_id" UUID,
    "paused_until" TIMESTAMP(3),
    "pause_reason" TEXT,
    "cancel_requested_at" TIMESTAMP(3),
    "estimate" JSONB,
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "unknown_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "replied_count" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outreach_batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outreach_renderings" (
    "batch_id" UUID NOT NULL,
    "language" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "translated_from_revision" INTEGER NOT NULL,
    "variant_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outreach_renderings_pkey" PRIMARY KEY ("batch_id","language")
);

CREATE TABLE "outreach_recipients" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "authority_id" UUID,
    "provider_record_id" TEXT,
    "contact_id" UUID,
    "address" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "language" TEXT NOT NULL,
    "fields" JSONB NOT NULL DEFAULT '{}',
    "state" TEXT NOT NULL DEFAULT 'pending',
    "skip_reason" TEXT,
    "claimed_at" TIMESTAMP(3),
    "send_key" UUID,
    "message_id" UUID,
    "conversation_id" UUID,
    "failure" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outreach_recipients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outreach_send_authority_epochs" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "actor_context" JSONB NOT NULL,
    "previous_epoch_id" UUID,
    "kind" TEXT NOT NULL,
    "content_revision" INTEGER NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "sender_binding" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outreach_send_authority_epochs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outreach_settings" (
    "team_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "sms_opt_out_line" JSONB NOT NULL DEFAULT '{}',
    "max_recipients_per_batch" INTEGER NOT NULL DEFAULT 500,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outreach_settings_pkey" PRIMARY KEY ("team_id")
);

ALTER TABLE "comms_messages" ADD COLUMN "outreach_recipient_id" UUID;

CREATE INDEX "message_templates_organization_id_team_id_created_at_idx" ON "message_templates"("organization_id", "team_id", "created_at");

CREATE UNIQUE INDEX "message_templates_team_id_name_key_key" ON "message_templates"("team_id", "name_key");

CREATE INDEX "message_template_variants_template_id_channel_language_appr_idx" ON "message_template_variants"("template_id", "channel", "language", "approval_state");

CREATE UNIQUE INDEX "message_template_variants_template_id_channel_language_revi_key" ON "message_template_variants"("template_id", "channel", "language", "revision");

CREATE INDEX "outreach_batches_organization_id_team_id_status_created_at_idx" ON "outreach_batches"("organization_id", "team_id", "status", "created_at");

CREATE INDEX "outreach_batches_status_scheduled_for_idx" ON "outreach_batches"("status", "scheduled_for");

CREATE INDEX "outreach_batches_endpoint_id_idx" ON "outreach_batches"("endpoint_id");

CREATE UNIQUE INDEX "outreach_recipients_send_key_key" ON "outreach_recipients"("send_key");

CREATE UNIQUE INDEX "outreach_recipients_message_id_key" ON "outreach_recipients"("message_id");

CREATE INDEX "outreach_recipients_batch_id_state_id_idx" ON "outreach_recipients"("batch_id", "state", "id");

CREATE INDEX "outreach_recipients_team_id_address_sent_at_idx" ON "outreach_recipients"("team_id", "address", "sent_at");

CREATE UNIQUE INDEX "outreach_recipients_batch_id_address_key" ON "outreach_recipients"("batch_id", "address");

CREATE INDEX "outreach_send_authority_epochs_batch_id_created_at_idx" ON "outreach_send_authority_epochs"("batch_id", "created_at");

CREATE UNIQUE INDEX "outreach_send_authority_epochs_id_batch_id_key" ON "outreach_send_authority_epochs"("id", "batch_id");

CREATE UNIQUE INDEX "comms_messages_outreach_recipient_id_key" ON "comms_messages"("outreach_recipient_id");

ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "message_template_variants" ADD CONSTRAINT "message_template_variants_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_proposed_by_agent_id_fkey" FOREIGN KEY ("proposed_by_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_current_authority_id_fkey" FOREIGN KEY ("current_authority_id") REFERENCES "outreach_send_authority_epochs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "outreach_renderings" ADD CONSTRAINT "outreach_renderings_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "outreach_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_recipients" ADD CONSTRAINT "outreach_recipients_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "outreach_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_send_authority_epochs" ADD CONSTRAINT "outreach_send_authority_epochs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "outreach_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_settings" ADD CONSTRAINT "outreach_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "outreach_settings" ADD CONSTRAINT "outreach_settings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_messages" ADD CONSTRAINT "comms_messages_outreach_recipient_id_fkey" FOREIGN KEY ("outreach_recipient_id") REFERENCES "outreach_recipients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The closed vocabularies the code writes; a new word is a new migration.
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_purpose_check"
  CHECK ("purpose" IN ('marketing', 'service'));
ALTER TABLE "message_template_variants" ADD CONSTRAINT "message_template_variants_channel_check"
  CHECK ("channel" IN ('sms', 'email', 'whatsapp'));
ALTER TABLE "message_template_variants" ADD CONSTRAINT "message_template_variants_approval_state_check"
  CHECK ("approval_state" IN ('not_required', 'draft', 'submitted', 'approved', 'rejected', 'paused', 'disabled'));
ALTER TABLE "message_template_variants" ADD CONSTRAINT "message_template_variants_provider_category_check"
  CHECK ("provider_category" IS NULL OR "provider_category" IN ('utility', 'marketing', 'authentication'));
ALTER TABLE "message_template_variants" ADD CONSTRAINT "message_template_variants_revision_check"
  CHECK ("revision" >= 1);
ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_channel_check"
  CHECK ("channel" IN ('sms', 'email', 'whatsapp'));
ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_purpose_check"
  CHECK ("purpose" IN ('marketing', 'service'));
ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_status_check"
  CHECK ("status" IN ('draft', 'proposed', 'approved', 'sending', 'paused', 'sent', 'cancelled', 'rejected'));
ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_audience_state_check"
  CHECK ("audience_state" IN ('none', 'resolving', 'ready'));
ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_pause_reason_check"
  CHECK ("pause_reason" IS NULL OR "pause_reason" IN ('providerLimit', 'senderUnavailable', 'credits', 'authorization'));
-- A WhatsApp batch goes out only as an approved template.
ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_whatsapp_template_check"
  CHECK ("channel" <> 'whatsapp' OR "template_id" IS NOT NULL);
ALTER TABLE "outreach_batches" ADD CONSTRAINT "outreach_batches_counts_check"
  CHECK ("recipient_count" >= 0 AND "sent_count" >= 0 AND "failed_count" >= 0 AND "unknown_count" >= 0
    AND "skipped_count" >= 0 AND "replied_count" >= 0);
ALTER TABLE "outreach_recipients" ADD CONSTRAINT "outreach_recipients_state_check"
  CHECK ("state" IN ('pending', 'sending', 'sent', 'unknown', 'failed', 'skipped'));
ALTER TABLE "outreach_recipients" ADD CONSTRAINT "outreach_recipients_skip_reason_check"
  CHECK (("state" = 'skipped') = ("skip_reason" IS NOT NULL));
-- A row is `sending` under exactly one claim; nothing else holds one.
ALTER TABLE "outreach_recipients" ADD CONSTRAINT "outreach_recipients_claim_check"
  CHECK (("state" = 'sending') = ("claimed_at" IS NOT NULL));
ALTER TABLE "outreach_send_authority_epochs" ADD CONSTRAINT "outreach_send_authority_epochs_kind_check"
  CHECK ("kind" IN ('initial', 'resume'));
ALTER TABLE "outreach_settings" ADD CONSTRAINT "outreach_settings_max_recipients_check"
  CHECK ("max_recipients_per_batch" BETWEEN 1 AND 10000);

-- The original human reference an epoch holds is never rewritten.
CREATE FUNCTION protect_outreach_send_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'outreach authority epochs are immutable';
END $$;
CREATE TRIGGER outreach_epoch_immutable BEFORE UPDATE ON outreach_send_authority_epochs
 FOR EACH ROW EXECUTE FUNCTION protect_outreach_send_authority();

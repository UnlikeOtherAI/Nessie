ALTER TABLE "comms_messages" ADD COLUMN "cc_addresses" JSONB;

CREATE TABLE "comms_crm_message_reviews" (
    "message_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewed_at" TIMESTAMP(3),
    "last_error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "comms_crm_message_reviews_pkey" PRIMARY KEY ("message_id"),
    CONSTRAINT "comms_crm_message_reviews_status_check" CHECK ("status" IN ('pending','done','unavailable'))
);
CREATE INDEX "comms_crm_message_reviews_status_updated_at_idx"
    ON "comms_crm_message_reviews"("status", "updated_at");
ALTER TABLE "comms_crm_message_reviews" ADD CONSTRAINT "comms_crm_message_reviews_message_id_fkey"
    FOREIGN KEY ("message_id") REFERENCES "comms_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "comms_crm_message_suggestions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "contact_id" UUID,
    "candidate_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "company_name" TEXT,
    "business_record_id" TEXT,
    "target_record_id" TEXT,
    "source_kind" TEXT NOT NULL,
    "source_text" TEXT,
    "values" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_automatically" BOOLEAN NOT NULL DEFAULT false,
    "provider_record_id" TEXT,
    "continuation" TEXT,
    "continuation_stage" TEXT,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "comms_crm_message_suggestions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "comms_crm_message_suggestions_kind_check" CHECK ("kind" IN ('person','business','location','contact_point')),
    CONSTRAINT "comms_crm_message_suggestions_source_check" CHECK ("source_kind" IN ('message','cc')),
    CONSTRAINT "comms_crm_message_suggestions_status_check" CHECK ("status" IN ('open','created','cancelled','unknown'))
);

CREATE UNIQUE INDEX "comms_crm_message_suggestions_message_id_candidate_key_key"
    ON "comms_crm_message_suggestions"("message_id", "candidate_key");
CREATE INDEX "comms_crm_message_suggestions_organization_id_team_id_conversation_id_status_idx"
    ON "comms_crm_message_suggestions"("organization_id", "team_id", "conversation_id", "status");
ALTER TABLE "comms_crm_message_suggestions" ADD CONSTRAINT "comms_crm_message_suggestions_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_crm_message_suggestions" ADD CONSTRAINT "comms_crm_message_suggestions_message_id_fkey"
    FOREIGN KEY ("message_id") REFERENCES "comms_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_crm_message_suggestions" ADD CONSTRAINT "comms_crm_message_suggestions_contact_id_fkey"
    FOREIGN KEY ("contact_id") REFERENCES "comms_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "comms_crm_suggestion_preferences" (
    "contact_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "comms_crm_suggestion_preferences_pkey" PRIMARY KEY ("contact_id", "kind"),
    CONSTRAINT "comms_crm_suggestion_preferences_kind_check" CHECK ("kind" IN ('person','business','location','contact_point'))
);
CREATE INDEX "comms_crm_suggestion_preferences_team_id_enabled_idx"
    ON "comms_crm_suggestion_preferences"("team_id", "enabled");
ALTER TABLE "comms_crm_suggestion_preferences" ADD CONSTRAINT "comms_crm_suggestion_preferences_contact_id_fkey"
    FOREIGN KEY ("contact_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "comms_translation_policies" (
  "team_id" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "provider" TEXT,
  "model" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updated_by_actor_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "comms_translation_policies_pkey" PRIMARY KEY ("team_id")
);

CREATE TABLE "comms_contact_language_policies" (
  "contact_id" UUID NOT NULL,
  "languages" TEXT[] NOT NULL,
  "preferred_language" TEXT,
  "handling" TEXT NOT NULL DEFAULT 'translation_allowed',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updated_by_user_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "comms_contact_language_policies_pkey" PRIMARY KEY ("contact_id")
);

CREATE TABLE "comms_conversation_translation_preferences" (
  "conversation_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'inherit',
  "target_language" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "comms_conversation_translation_preferences_pkey"
    PRIMARY KEY ("conversation_id", "user_id")
);

CREATE TABLE "comms_message_translations" (
  "id" UUID NOT NULL,
  "message_id" UUID NOT NULL,
  "target_language" TEXT NOT NULL,
  "source_hash" TEXT NOT NULL,
  "source_language" TEXT NOT NULL,
  "translated_body" TEXT NOT NULL,
  "model_provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "policy_revision" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "comms_message_translations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "comms_conversation_translation_preferences_user_id_idx"
  ON "comms_conversation_translation_preferences"("user_id");

CREATE UNIQUE INDEX "comms_message_translation_cache_key"
  ON "comms_message_translations"(
    "message_id", "target_language", "source_hash", "model_provider", "model", "policy_revision"
  );

CREATE INDEX "comms_message_translations_message_target_idx"
  ON "comms_message_translations"("message_id", "target_language");

ALTER TABLE "comms_translation_policies"
  ADD CONSTRAINT "comms_translation_policies_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_contact_language_policies"
  ADD CONSTRAINT "comms_contact_language_policies_contact_id_fkey"
  FOREIGN KEY ("contact_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_conversation_translation_preferences"
  ADD CONSTRAINT "comms_conversation_translation_preferences_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_conversation_translation_preferences"
  ADD CONSTRAINT "comms_conversation_translation_preferences_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_message_translations"
  ADD CONSTRAINT "comms_message_translations_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "comms_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

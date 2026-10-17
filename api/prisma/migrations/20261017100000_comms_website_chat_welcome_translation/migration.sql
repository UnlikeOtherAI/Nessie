ALTER TABLE "comms_website_chat_widgets"
  ADD COLUMN "welcome_revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "welcome_publisher_user_id" UUID;

-- A welcome edit records its actor and changed field in CommsActivity. Older
-- widgets without such an event use the recorded creator of the widget.
UPDATE "comms_website_chat_widgets" AS widget
SET "welcome_publisher_user_id" = COALESCE(
  (
    SELECT activity."actor_user_id"
    FROM "comms_activities" AS activity
    WHERE activity."endpoint_id" = widget."endpoint_id"
      AND activity."kind" = 'website_chat_changed'
      AND activity."actor_user_id" IS NOT NULL
      AND activity."detail" @> '{"changed":["appearance.welcome"]}'::jsonb
    ORDER BY activity."created_at" DESC
    LIMIT 1
  ),
  widget."crm_identity_user_id"
);

ALTER TABLE "comms_website_chat_widgets"
  ADD CONSTRAINT "comms_website_chat_welcome_publisher_fkey"
    FOREIGN KEY ("welcome_publisher_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "website_chat_welcome_translations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "endpoint_id" UUID NOT NULL,
  "welcome_revision" INTEGER NOT NULL,
  "source_hash" CHAR(64) NOT NULL,
  "target_language" VARCHAR(64) NOT NULL,
  "provider" VARCHAR(128) NOT NULL,
  "model" VARCHAR(255) NOT NULL,
  "policy_revision" INTEGER NOT NULL,
  "translated_text" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "website_chat_welcome_translations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "website_chat_welcome_translation_key" UNIQUE
    ("endpoint_id", "welcome_revision", "source_hash", "target_language", "provider", "model", "policy_revision"),
  CONSTRAINT "website_chat_welcome_translations_widget_fkey"
    FOREIGN KEY ("endpoint_id") REFERENCES "comms_website_chat_widgets"("endpoint_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "website_chat_welcome_translation_claims" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "endpoint_id" UUID NOT NULL,
  "welcome_revision" INTEGER NOT NULL,
  "source_hash" CHAR(64) NOT NULL,
  "target_language" VARCHAR(64) NOT NULL,
  "provider" VARCHAR(128) NOT NULL,
  "model" VARCHAR(255) NOT NULL,
  "policy_revision" INTEGER NOT NULL,
  "claim_token" UUID NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "website_chat_welcome_translation_claims_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "website_chat_welcome_claim_key" UNIQUE
    ("endpoint_id", "welcome_revision", "source_hash", "target_language", "provider", "model", "policy_revision"),
  CONSTRAINT "website_chat_welcome_translation_claims_widget_fkey"
    FOREIGN KEY ("endpoint_id") REFERENCES "comms_website_chat_widgets"("endpoint_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "website_chat_welcome_translation_claims_expires_at_idx"
  ON "website_chat_welcome_translation_claims"("expires_at");

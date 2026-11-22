CREATE TYPE "ClientsChannelAudience" AS ENUM ('personal', 'team');

ALTER TABLE "comms_endpoints"
  ADD COLUMN "audience" "ClientsChannelAudience",
  ADD COLUMN "personal_owner_user_id" UUID REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "shared_at" TIMESTAMP(3),
  ADD CONSTRAINT "comms_endpoint_owner_matches_audience" CHECK (
    CASE WHEN "audience" = 'personal' THEN
      "personal_owner_user_id" IS NOT NULL AND "grant_required" AND "shared_at" IS NULL
    WHEN "audience" = 'team' THEN
      "personal_owner_user_id" IS NULL AND NOT "grant_required"
    ELSE "personal_owner_user_id" IS NULL AND "shared_at" IS NULL END
  );

ALTER TABLE "comms_messages" ADD COLUMN "whatsapp_media_id" TEXT;

CREATE TABLE "comms_whatsapp_connections" (
  "endpoint_id" UUID PRIMARY KEY REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "business_id" TEXT NOT NULL,
  "phone_id" TEXT NOT NULL UNIQUE,
  "token_ciphertext" TEXT,
  "subscribed_at" TIMESTAMP(3),
  "setup_claim_id" UUID,
  "setup_retry_at" TIMESTAMP(3)
);

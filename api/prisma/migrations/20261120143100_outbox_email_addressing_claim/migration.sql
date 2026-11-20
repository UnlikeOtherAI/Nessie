-- A worker that predates reviewed email addressing cannot claim a draft carrying it.
ALTER TABLE "outbox_items"
  ADD COLUMN "email_addressing_claim_key" UUID,
  ADD CONSTRAINT "outbox_email_addressing_claim"
    CHECK (
      "status" <> 'sending'
      OR ("email_sender_endpoint_id" IS NULL AND "email_to" IS NULL AND "email_cc" IS NULL)
      OR ("email_addressing_claim_key" IS NOT NULL AND "send_key" IS NOT NULL AND "email_addressing_claim_key" = "send_key")
    );

ALTER TABLE "comms_crm_create_attempts"
  ADD COLUMN "pending_token" TEXT,
  ADD COLUMN "pending_token_expires_at" TIMESTAMP(3);
CREATE INDEX "crm_create_pending_token_expiry_idx"
  ON "comms_crm_create_attempts"("pending_token_expires_at");

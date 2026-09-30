-- Fixed service request replay protection; expired proofs remain invalid by JWT time checks.
CREATE TABLE "learning_authority_requests" (
  "jti" TEXT PRIMARY KEY,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "learning_authority_requests_expires_at_idx" ON "learning_authority_requests"("expires_at");
ALTER TABLE "learning_cohorts" ADD COLUMN "processor_id" TEXT;
ALTER TABLE "learning_cohorts" ADD CONSTRAINT "learning_cohorts_processor_id_check"
  CHECK ("processor_id" IS NULL OR "processor_id" = 'jina');

ALTER TABLE "phone_calls"
  ADD COLUMN "proof_state" TEXT NOT NULL DEFAULT 'unstarted',
  ADD COLUMN "proof_challenge_id" UUID,
  ADD COLUMN "caller_subject" TEXT,
  ADD COLUMN "caller_token_version" INTEGER,
  ADD COLUMN "caller_proof_expires_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "phone_calls_proof_challenge_id_key"
  ON "phone_calls"("proof_challenge_id");

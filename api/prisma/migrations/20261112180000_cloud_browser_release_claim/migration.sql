ALTER TABLE "cloud_browsers"
  ADD COLUMN "release_claim_id" UUID,
  ADD COLUMN "release_claim_expires_at" TIMESTAMP(3);

ALTER TABLE "cloud_browsers"
  ADD COLUMN "release_claim_id" UUID,
  ADD COLUMN "release_claim_expires_at" TIMESTAMP(3);

ALTER TABLE "browser_cookie_imports"
  ADD COLUMN "actor_context" JSONB,
  ADD COLUMN "claim_id" UUID,
  ADD COLUMN "claim_expires_at" TIMESTAMP(3);

CREATE INDEX "browser_cookie_imports_state_expires_at_idx"
  ON "browser_cookie_imports"("state", "expires_at");
CREATE INDEX "browser_cookie_imports_state_claim_expires_at_idx"
  ON "browser_cookie_imports"("state", "claim_expires_at");

-- Stable source family linkage only; no copied UOA identity or membership data.
ALTER TABLE "uoa_assurance_credentials" ADD COLUMN IF NOT EXISTS "family_id" UUID;
CREATE INDEX IF NOT EXISTS "uoa_assurance_credentials_family_id_idx"
  ON "uoa_assurance_credentials" ("family_id");
-- Existing custody is pre-activation and must obtain fresh metadata before use.
ALTER TABLE "uoa_assurance_credentials" ADD COLUMN IF NOT EXISTS "client_domain" TEXT;
ALTER TABLE "uoa_assurance_credentials" ADD COLUMN IF NOT EXISTS "connection_id" TEXT;

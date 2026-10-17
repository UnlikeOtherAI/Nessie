-- Additive custody only. Existing identities keep their ids and must reauthenticate
-- when UOA enables its minimum assurance contract; no proof is fabricated/backfilled.
CREATE TABLE IF NOT EXISTS "uoa_assurance_credentials" (
  "id" UUID PRIMARY KEY, "assurance_id" TEXT NOT NULL, "subject" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL, "team_id" TEXT NOT NULL, "token_version" INTEGER NOT NULL,
  "ciphertext" TEXT NOT NULL, "iv" TEXT NOT NULL, "auth_tag" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL, "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "uoa_assurance_credentials_subject_organization_id_idx"
  ON "uoa_assurance_credentials" ("subject", "organization_id");
CREATE INDEX IF NOT EXISTS "uoa_assurance_credentials_expires_at_idx"
  ON "uoa_assurance_credentials" ("expires_at");
ALTER TABLE "uoa_session_credentials" ADD COLUMN IF NOT EXISTS "assurance_credential_id" UUID;

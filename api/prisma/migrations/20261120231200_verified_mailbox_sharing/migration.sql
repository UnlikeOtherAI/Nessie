CREATE TABLE "mailbox_share_requests" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations" ("id") ON DELETE CASCADE,
  "team_id" UUID NOT NULL REFERENCES "teams" ("id") ON DELETE CASCADE,
  "owner_user_id" UUID NOT NULL,
  "source_kind" TEXT NOT NULL CHECK ("source_kind" IN ('gmail','mailbox')),
  "source_id" UUID NOT NULL,
  "source_revision" INTEGER NOT NULL,
  "address" TEXT NOT NULL,
  "consent_origin" JSONB NOT NULL,
  "credential_envelope" TEXT NOT NULL,
  "challenge_hash" TEXT NOT NULL,
  "verified_at" TIMESTAMP(3),
  "expires_at" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "mailbox_share_requests_team_id_source_kind_source_id_key"
  ON "mailbox_share_requests" ("team_id","source_kind","source_id");
CREATE INDEX "mailbox_share_requests_expires_at_idx" ON "mailbox_share_requests" ("expires_at");

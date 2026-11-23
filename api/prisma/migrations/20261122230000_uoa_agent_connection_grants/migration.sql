-- A UOA agent connection grant held for one connected program and team, beside session proofs.
ALTER TABLE "uoa_assurance_credentials" ADD COLUMN "kind" VARCHAR(20) NOT NULL DEFAULT 'session';
ALTER TABLE "uoa_assurance_credentials" ADD COLUMN "agent_grant_request_id" UUID;
ALTER TABLE "uoa_assurance_credentials" ADD CONSTRAINT "uoa_assurance_credentials_kind_check"
  CHECK (("kind" = 'session' AND "agent_grant_request_id" IS NULL)
    OR ("kind" = 'agent_grant' AND "agent_grant_request_id" IS NOT NULL));

-- Device-grant clients that asked for rotating refresh tokens.
ALTER TABLE "agent_authorization_requests" ADD COLUMN "refresh_tokens" BOOLEAN NOT NULL DEFAULT false;

-- Every refresh token an agent credential rotated away from, for chain-wide replay detection.
CREATE TABLE "agent_refresh_token_retirements" (
    "hash" TEXT NOT NULL,
    "credential_id" UUID NOT NULL,
    "retired_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "successor_ciphertext" TEXT,
    "successor_iv" TEXT,
    "successor_auth_tag" TEXT,
    CONSTRAINT "agent_refresh_token_retirements_pkey" PRIMARY KEY ("hash")
);
CREATE INDEX "agent_refresh_token_retirements_credential_id_idx" ON "agent_refresh_token_retirements"("credential_id");
ALTER TABLE "agent_refresh_token_retirements" ADD CONSTRAINT "agent_refresh_token_retirements_credential_id_fkey"
  FOREIGN KEY ("credential_id") REFERENCES "agent_access_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

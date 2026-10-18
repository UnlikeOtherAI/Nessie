-- OAuth 2.1 authorization-code grant for the MCP endpoint, beside the device
-- grant it already had.
--
-- The device grant (RFC 8628) serves an agent with no browser. ChatGPT, Claude
-- and Claude Code can open a browser, and they speak only the MCP authorization
-- profile: Dynamic Client Registration, authorization code with PKCE, refresh
-- tokens. None of them can be handed a pasted bearer token, so without this the
-- endpoint was unreachable from the clients people actually use.
--
-- The person's decision is the same either way, so both grants share
-- `agent_authorization_requests` and its approval columns; `grant` says which
-- way the request arrived and the CHECK below keeps each kind complete.
-- Additive only: the previous release's replicas keep writing device rows,
-- which carry both device columns and default to `device_code`.

CREATE TYPE "AgentAuthorizationGrant" AS ENUM ('device_code', 'authorization_code');

-- RFC 7591 registration. Open, because it grants nothing: it pins the redirect
-- URIs an authorization may send a code to.
CREATE TABLE "agent_oauth_clients" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "client_name" TEXT NOT NULL,
  "redirect_uris" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "token_endpoint_auth_method" TEXT NOT NULL,
  "client_secret_hash" TEXT,
  "client_uri" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_oauth_clients_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_oauth_clients_auth_method_check" CHECK (
    "token_endpoint_auth_method" IN ('none', 'client_secret_post', 'client_secret_basic')
  ),
  -- A client that authenticates with a secret has one; a public client has none.
  CONSTRAINT "agent_oauth_clients_secret_check" CHECK (
    ("token_endpoint_auth_method" = 'none') = ("client_secret_hash" IS NULL)
  )
);

ALTER TABLE "agent_authorization_requests"
  ADD COLUMN "grant" "AgentAuthorizationGrant" NOT NULL DEFAULT 'device_code',
  ADD COLUMN "oauth_client_id" UUID,
  ADD COLUMN "redirect_uri" TEXT,
  ADD COLUMN "oauth_state" TEXT,
  ADD COLUMN "code_challenge" TEXT,
  ADD COLUMN "resource" TEXT,
  ADD COLUMN "authorization_code_hash" TEXT,
  ADD COLUMN "authorization_code_expires_at" TIMESTAMP(3),
  ADD COLUMN "credential_id" UUID,
  ALTER COLUMN "device_code_hash" DROP NOT NULL,
  ALTER COLUMN "user_code" DROP NOT NULL,
  ADD CONSTRAINT "agent_authorization_requests_grant_check" CHECK (
    ("grant" = 'device_code'
      AND "device_code_hash" IS NOT NULL
      AND "user_code" IS NOT NULL
      AND "oauth_client_id" IS NULL)
    OR ("grant" = 'authorization_code'
      AND "device_code_hash" IS NULL
      AND "user_code" IS NULL
      AND "oauth_client_id" IS NOT NULL
      AND "redirect_uri" IS NOT NULL
      AND "code_challenge" IS NOT NULL)
  );

CREATE UNIQUE INDEX "agent_authorization_requests_authorization_code_hash_key"
  ON "agent_authorization_requests"("authorization_code_hash");

ALTER TABLE "agent_authorization_requests"
  ADD CONSTRAINT "agent_authorization_requests_oauth_client_id_fkey"
  FOREIGN KEY ("oauth_client_id") REFERENCES "agent_oauth_clients"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- An OAuth credential's access token is short-lived and replaced through a
-- rotating refresh token; `expires_at` stays the date the person agreed to.
-- A device-grant credential leaves all three null and keeps its one token.
ALTER TABLE "agent_access_credentials"
  ADD COLUMN "oauth_client_id" UUID,
  ADD COLUMN "access_expires_at" TIMESTAMP(3),
  ADD COLUMN "refresh_token_hash" TEXT;

CREATE UNIQUE INDEX "agent_access_credentials_refresh_token_hash_key"
  ON "agent_access_credentials"("refresh_token_hash");

ALTER TABLE "agent_access_credentials"
  ADD CONSTRAINT "agent_access_credentials_oauth_client_id_fkey"
  FOREIGN KEY ("oauth_client_id") REFERENCES "agent_oauth_clients"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

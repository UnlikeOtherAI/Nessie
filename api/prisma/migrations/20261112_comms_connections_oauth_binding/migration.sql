CREATE TABLE "outbound_oauth_bindings" (
  "id" TEXT PRIMARY KEY,
  "callback_path" TEXT NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "authorization_origin" JSONB NOT NULL,
  "client_challenge" TEXT,
  "browser_hash" TEXT,
  "proof_hash" TEXT,
  "callback_ciphertext" TEXT,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "claimed_at" TIMESTAMP(3),
  CONSTRAINT "outbound_oauth_bindings_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "outbound_oauth_binding_proof" CHECK (("client_challenge" IS NULL) <> ("browser_hash" IS NULL))
);
CREATE INDEX "outbound_oauth_bindings_expires_at_idx" ON "outbound_oauth_bindings"("expires_at");

-- Pre-binding attempts cannot be completed after this security boundary changes.
ALTER TABLE "comms_meta_connect_sessions" ADD COLUMN "team_id" UUID;

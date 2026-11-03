ALTER TABLE "site_agent_page_observations" ALTER COLUMN "user_id" DROP NOT NULL;
ALTER TABLE "site_agent_page_observations" ALTER COLUMN "token_version" DROP NOT NULL;
ALTER TABLE "site_agent_page_observations" ADD COLUMN "external_subject_ref" TEXT;
CREATE TABLE "site_agent_host_authorizations" (
  "id" UUID PRIMARY KEY, "installation_id" UUID NOT NULL UNIQUE,
  "revision" INTEGER NOT NULL DEFAULT 1, "enabled" BOOLEAN NOT NULL DEFAULT true,
  "issuer" TEXT NOT NULL, "external_tenant_ref" TEXT NOT NULL,
  "public_key" JSONB NOT NULL, "sponsor_origin" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("installation_id") REFERENCES "site_agent_installations"("id") ON DELETE CASCADE
);
CREATE TABLE "site_agent_host_handoffs" (
  "id" UUID PRIMARY KEY, "authorization_id" UUID NOT NULL,
  "authorization_revision" INTEGER NOT NULL, "assertion_digest" TEXT NOT NULL UNIQUE,
  "token_digest" TEXT NOT NULL UNIQUE, "external_subject_ref" TEXT NOT NULL,
  "host_session_ref" TEXT NOT NULL, "redeem_before" TIMESTAMP(3) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL, "consumed_at" TIMESTAMP(3),
  FOREIGN KEY ("authorization_id") REFERENCES "site_agent_host_authorizations"("id") ON DELETE CASCADE
);
CREATE INDEX "site_agent_host_handoffs_expires_at_idx" ON "site_agent_host_handoffs"("expires_at");

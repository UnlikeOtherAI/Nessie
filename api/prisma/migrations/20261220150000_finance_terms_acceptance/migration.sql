-- Immutable, append-only evidentiary audit log for Finance & CFO Terms & Legal
-- Disclaimer acceptances (UK FSMA 2000 / UCTA 1977 & CZ Act 523/1992 / 89/2012 Sb.).
CREATE TABLE IF NOT EXISTS "finance_terms_acceptances" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID,
  "user_id" UUID NOT NULL,
  "user_email" VARCHAR(320) NOT NULL,
  "user_display_name" VARCHAR(256),
  "uoa_sub" VARCHAR(256),
  "terms_version" VARCHAR(64) NOT NULL,
  "terms_content_sha256" CHAR(64) NOT NULL,
  "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ip_address" VARCHAR(64) NOT NULL,
  "forwarded_for" VARCHAR(256),
  "user_agent" VARCHAR(512) NOT NULL,
  "accept_language" VARCHAR(256),
  "ui_locale" VARCHAR(32) NOT NULL,
  "client_timezone" VARCHAR(64) NOT NULL,
  "surface" VARCHAR(32) NOT NULL,
  "page_url" VARCHAR(512),
  "browser_signature_hash" CHAR(64) NOT NULL,
  "client_metadata_json" JSONB NOT NULL,
  "acknowledgements_json" JSONB NOT NULL,
  "acceptance_digest_sha256" CHAR(64) NOT NULL,
  CONSTRAINT "finance_terms_acceptances_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "finance_terms_acceptances_organization_id_user_id_terms_version_idx"
  ON "finance_terms_acceptances" ("organization_id", "user_id", "terms_version");

CREATE INDEX IF NOT EXISTS "finance_terms_acceptances_user_id_accepted_at_idx"
  ON "finance_terms_acceptances" ("user_id", "accepted_at");

CREATE INDEX IF NOT EXISTS "finance_terms_acceptances_organization_id_accepted_at_idx"
  ON "finance_terms_acceptances" ("organization_id", "accepted_at");

SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- A login is more than a password (docs/secret-management-spec.md → "Login
-- details"): who signs in, where, and a note, kept as plain metadata beside
-- the secret. Nullable with no default, so existing rows are untouched.
ALTER TABLE "secrets"
  ADD COLUMN "user_name" TEXT,
  ADD COLUMN "web_address" TEXT,
  ADD COLUMN "note" TEXT;

-- A person's proof of presence for showing secrets (docs/secret-management-spec.md
-- → "Showing a secret"): bound to one session, person, organisation and team,
-- good for five minutes. It never holds a password, a code or a value.
CREATE TABLE "secret_reveal_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "session_id" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "challenge_nonce" TEXT,
    "uoa_challenge_id" TEXT,
    "verified_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "secret_reveal_verifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "secret_reveal_verifications_method_check" CHECK ("method" IN ('password', 'sso_code')),
    CONSTRAINT "secret_reveal_verifications_status_check" CHECK ("status" IN ('pending', 'verified')),
    CONSTRAINT "secret_reveal_verifications_verified_check"
      CHECK (("status" = 'verified') = ("verified_at" IS NOT NULL))
);

CREATE INDEX "secret_reveal_verifications_session_id_user_id_idx"
  ON "secret_reveal_verifications"("session_id", "user_id");
CREATE INDEX "secret_reveal_verifications_user_id_expires_at_idx"
  ON "secret_reveal_verifications"("user_id", "expires_at");

ALTER TABLE "secret_reveal_verifications" ADD CONSTRAINT "secret_reveal_verifications_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "secret_reveal_verifications" ADD CONSTRAINT "secret_reveal_verifications_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The family Safe wrote a login's details into the description as labelled
-- lines (the retired `admin/src/family/safe/login-record.ts`):
--
--     Broadband
--     User name: carter.family
--     Web address: example.net
--     Note: Router is in the hall cupboard.
--
-- Only rows that are exactly that shape move: the Safe's own key prefix, a
-- project secret, untouched fields, and the lines in the order it wrote them.
-- An address becomes an http(s) address as the Safe linked it (no scheme means
-- https); a row whose address cannot be kept that way stays as it was.
WITH parsed AS (
  SELECT "id", regexp_match("description",
    E'^([^\\n]*)(?:\\nUser name: ([^\\n]*))?(?:\\nWeb address: ([^\\n]*))?(?:\\nNote: (.*))?$') AS m
  FROM "secrets"
  WHERE "name" LIKE 'LOGIN\_%' AND "scope_type" = 'project' AND "description" IS NOT NULL
    AND "user_name" IS NULL AND "web_address" IS NULL AND "note" IS NULL
    AND "description" ~ E'\\n(User name|Web address|Note): '
), fields AS (
  SELECT "id",
    btrim(m[1]) AS for_line,
    NULLIF(btrim(m[2]), '') AS user_name,
    CASE
      WHEN m[3] IS NULL OR btrim(m[3]) = '' THEN NULL
      WHEN btrim(m[3]) ~* '^https?://[^[:space:]]+$' THEN btrim(m[3])
      WHEN btrim(m[3]) !~* '^[a-z][a-z0-9+.-]*:' AND btrim(m[3]) ~ '^[^[:space:]]+$' THEN 'https://' || btrim(m[3])
      ELSE ''
    END AS web_address,
    NULLIF(btrim(m[4]), '') AS note
  FROM parsed
  WHERE m IS NOT NULL
)
UPDATE "secrets" AS s
SET "description" = NULLIF(f.for_line, ''),
    "user_name" = f.user_name,
    "web_address" = f.web_address,
    "note" = f.note
FROM fields AS f
WHERE s."id" = f."id"
  AND f.web_address IS DISTINCT FROM ''
  AND char_length(coalesce(f.user_name, '')) <= 200
  AND char_length(coalesce(f.web_address, '')) <= 2048
  AND char_length(coalesce(f.note, '')) <= 1000;

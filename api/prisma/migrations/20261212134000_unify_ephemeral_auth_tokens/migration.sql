-- Wave 1 (P2):
--   Introduce unified `ephemeral_auth_tokens` table, backfill any live rows
--   from 10 short-lived OAuth/challenge/replay/verification/cache tables, and
--   drop the 10 legacy tables.

CREATE TABLE "ephemeral_auth_tokens" (
    "kind" TEXT NOT NULL,
    "lookup_key" TEXT NOT NULL,
    "organization_id" UUID,
    "user_id" UUID,
    "subject_id" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "secret_ciphertext" TEXT,
    "key_version" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ephemeral_auth_tokens_pkey" PRIMARY KEY ("kind", "lookup_key")
) WITH (fillfactor = 80);

CREATE INDEX "ephemeral_auth_tokens_expires_at_idx"
    ON "ephemeral_auth_tokens" ("expires_at");

CREATE INDEX "ephemeral_auth_tokens_kind_subject_id_idx"
    ON "ephemeral_auth_tokens" ("kind", "subject_id")
    WHERE "subject_id" IS NOT NULL;

CREATE INDEX "ephemeral_auth_tokens_kind_org_user_idx"
    ON "ephemeral_auth_tokens" ("kind", "organization_id", "user_id")
    WHERE "kind" = 'comms_oauth_state' AND "organization_id" IS NOT NULL;

-- Backfill live rows from the 10 ephemeral tables
INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "expires_at", "consumed_at", "created_at")
SELECT 'public_form_challenge', "signature", "expires_at", "used_at", "used_at"
FROM "public_form_challenges"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "payload", "expires_at", "created_at")
SELECT 'finance_payslip_verification', "session_id", jsonb_build_object('scopeHash', "scope_hash"), "expires_at", NOW()
FROM "finance_payslip_verifications"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "subject_id", "expires_at", "consumed_at", "created_at")
SELECT 'executor_daemon_challenge', "challenge_hash", "executor_id"::text, "expires_at", "consumed_at", "created_at"
FROM "executor_daemon_challenges"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "subject_id", "payload", "expires_at", "consumed_at", "created_at")
SELECT
    'executor_personal_inference_challenge',
    "id"::text,
    "executor_id"::text,
    jsonb_build_object(
        'executorId', "executor_id"::text,
        'profileId', "profile_id"::text,
        'publicKey', "public_key",
        'publicKeyFingerprint', "public_key_fingerprint",
        'parentConnectionEpoch', "parent_connection_epoch"::text,
        'authorityDigest', "authority_digest",
        'uoaIdentity', "uoa_identity",
        'authority', "authority",
        'nonce', "nonce"
    ),
    "expires_at",
    "consumed_at",
    "created_at"
FROM "executor_personal_inference_challenges"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "subject_id", "expires_at", "created_at")
SELECT 'executor_t3_proof_replay', "thumbprint" || ':' || "jti_hash", "family_id"::text, "expires_at", NOW()
FROM "executor_t3_proof_replays"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "payload", "expires_at", "consumed_at", "created_at")
SELECT 'bootstrap_token', "id", jsonb_build_object('token', "token"), "expires_at", "consumed_at", "created_at"
FROM "bootstrap_tokens"
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "subject_id", "payload", "expires_at", "created_at")
SELECT
    'message_card_text',
    "key",
    "message_id"::text,
    jsonb_build_object('leaseToken', "lease_token"::text, 'text', "text"),
    "expires_at",
    NOW()
FROM "message_card_texts"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "organization_id", "user_id", "subject_id", "payload", "expires_at", "created_at")
SELECT 'board_source_oauth_state', "token", "organization_id", "user_id", "provider"::text, "payload", "expires_at", "created_at"
FROM "board_source_oauth_states"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "payload", "expires_at", "created_at")
SELECT 'mcp_oauth_state', "token", "payload", "expires_at", "created_at"
FROM "mcp_oauth_states"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" ("kind", "lookup_key", "organization_id", "user_id", "subject_id", "payload", "expires_at", "consumed_at", "created_at")
SELECT 'comms_oauth_state', "token", "organization_id", "user_id", "provider"::text, "payload", "expires_at", "consumed_at", "created_at"
FROM "comms_oauth_states"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

-- Preserve cascade cleanup of T3 proof replay tokens when a credential family is deleted
CREATE OR REPLACE FUNCTION "cascade_t3_family_ephemeral_replays"() RETURNS TRIGGER AS $$
BEGIN
    DELETE FROM "ephemeral_auth_tokens"
    WHERE "kind" = 'executor_t3_proof_replay' AND "subject_id" = OLD."id"::text;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "executor_t3_family_delete_replays"
    AFTER DELETE ON "executor_t3_credential_families"
    FOR EACH ROW EXECUTE FUNCTION "cascade_t3_family_ephemeral_replays"();

-- Drop consolidated ephemeral tables
DROP TABLE "public_form_challenges";
DROP TABLE "finance_payslip_verifications";
DROP TABLE "executor_daemon_challenges";
DROP TABLE "executor_personal_inference_challenges";
DROP TABLE "executor_t3_proof_replays";
DROP TABLE "bootstrap_tokens";
DROP TABLE "message_card_texts";
DROP TABLE "board_source_oauth_states";
DROP TABLE "mcp_oauth_states";
DROP TABLE "comms_oauth_states";

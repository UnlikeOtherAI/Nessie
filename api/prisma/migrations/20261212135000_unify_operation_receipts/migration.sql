-- Wave 1 / Pillar 4:
-- Unify 9 single-purpose idempotency, deduplication, and short-lived
-- operation-claim tables into `operation_receipts`.

CREATE TABLE "operation_receipts" (
    "scope_kind" TEXT NOT NULL,
    "scope_id" TEXT NOT NULL,
    "operation_key" TEXT NOT NULL,
    "id" UUID,
    "organization_id" UUID,
    "input_hash" TEXT,
    "status" TEXT,
    "payload" JSONB,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_receipts_pkey" PRIMARY KEY ("scope_kind", "scope_id", "operation_key"),
    CONSTRAINT "operation_receipts_folder_sync_digest_check" CHECK (
        "scope_kind" <> 'executor_folder_sync'
        OR ("input_hash" IS NOT NULL AND "input_hash" ~ '^sha256:[0-9a-f]{64}$')
    ),
    CONSTRAINT "operation_receipts_inbound_email_source_check" CHECK (
        "scope_kind" <> 'inbound_email_send'
        OR (
            ("status" = 'clients' AND ("payload"->>'connectionId') IS NULL)
            OR ("status" IN ('mailbox', 'gmail') AND ("payload"->>'connectionId') IS NOT NULL)
        )
    ),
    CONSTRAINT "operation_receipts_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
) WITH (fillfactor = 80);

CREATE UNIQUE INDEX "operation_receipts_id_key"
    ON "operation_receipts"("id")
    WHERE "id" IS NOT NULL;

CREATE INDEX "operation_receipts_scope_kind_created_at_idx"
    ON "operation_receipts"("scope_kind", "created_at")
    WHERE "scope_kind" = 'executor_folder_sync';

CREATE INDEX "operation_receipts_expires_at_idx"
    ON "operation_receipts"("expires_at")
    WHERE "expires_at" IS NOT NULL;

CREATE INDEX "operation_receipts_scope_kind_organization_id_idx"
    ON "operation_receipts"("scope_kind", "organization_id")
    WHERE "organization_id" IS NOT NULL;

-- Backfill existing rows from all 9 legacy tables.
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "input_hash")
SELECT 'outbox_edit', "item_id"::text, "actor_id"::text || ':' || "mutation_key", "digest"
FROM "outbox_edit_receipts"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "status", "input_hash")
SELECT 'outbox_agent_mutation', "team_id"::text || ':' || "agent_id"::text, "key", "operation", "digest"
FROM "outbox_agent_mutations"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "input_hash", "payload")
SELECT 'outbox_prepare', "request_id"::text, "key", "digest", "result"
FROM "outbox_prepare_mutations"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "input_hash")
SELECT 'outbox_revision', "item_id"::text, "key", "digest"
FROM "outbox_revision_mutations"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "input_hash", "payload", "created_at")
SELECT 'executor_folder_sync', "executor_id"::text, "operation_key"::text, "request_digest", "result", "created_at"
FROM "executor_folder_sync_operations"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" (
    "scope_kind", "scope_id", "operation_key", "organization_id", "status", "input_hash", "payload", "updated_at"
)
SELECT
    'inbound_email_send',
    'global',
    "key",
    "organization_id",
    "source",
    "request_id"::text,
    CASE WHEN "connection_id" IS NOT NULL THEN jsonb_build_object('connectionId', "connection_id"::text) ELSE '{}'::jsonb END,
    "updated_at"
FROM "inbound_email_send_claims"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "created_at")
SELECT 'board_watch_notification', "task_id"::text, "fingerprint", "created_at"
FROM "board_watch_notifications"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" ("id", "scope_kind", "scope_id", "operation_key", "created_at")
SELECT "id", 'crm_watch_delivery', "watch_id"::text, "event_key", "created_at"
FROM "comms_crm_watch_deliveries"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

INSERT INTO "operation_receipts" (
    "scope_kind", "scope_id", "operation_key", "input_hash", "payload", "expires_at", "created_at"
)
SELECT
    'website_chat_welcome_claim',
    "endpoint_id"::text,
    concat_ws(
        chr(31),
        "welcome_revision"::text,
        btrim("source_hash"),
        "target_language",
        "provider",
        "model",
        "policy_revision"::text
    ),
    "claim_token"::text,
    jsonb_build_object(
        'welcomeRevision', "welcome_revision",
        'sourceHash', btrim("source_hash"),
        'targetLanguage', "target_language",
        'provider', "provider",
        'model', "model",
        'policyRevision', "policy_revision"
    ),
    "expires_at",
    "created_at"
FROM "website_chat_welcome_translation_claims"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

-- Drop the 9 legacy receipt/claim/dedupe tables.
DROP TABLE "outbox_edit_receipts";
DROP TABLE "outbox_agent_mutations";
DROP TABLE "outbox_prepare_mutations";
DROP TABLE "outbox_revision_mutations";
DROP TABLE "executor_folder_sync_operations";
DROP TABLE "inbound_email_send_claims";
DROP TABLE "board_watch_notifications";
DROP TABLE "comms_crm_watch_deliveries";
DROP TABLE "website_chat_welcome_translation_claims";

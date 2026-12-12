-- Wave 1 (P1 + P3A):
--   1. Drop 4 verified unused/retired tables and 1 unused enum.
--   2. Introduce unified `system_cursors` table, backfill existing rows from
--      7 single-purpose cursor/watermark/sequence tables, and drop those 7 tables.

CREATE TABLE "system_cursors" (
    "namespace" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "group_key" TEXT,
    "value_bigint" BIGINT,
    "cursor_text" TEXT,
    "timestamp_value" TIMESTAMPTZ,
    "metadata" JSONB,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_cursors_pkey" PRIMARY KEY ("namespace", "scope_key")
) WITH (fillfactor = 70);

CREATE INDEX "system_cursors_namespace_group_key_idx"
    ON "system_cursors" ("namespace", "group_key")
    WHERE "group_key" IS NOT NULL;

-- Backfill: push_registration_generations
INSERT INTO "system_cursors" ("namespace", "scope_key", "value_bigint", "updated_at")
SELECT 'push_registration_generation', 'global', "value", NOW()
FROM "push_registration_generations"
WHERE "id" = 1
ON CONFLICT ("namespace", "scope_key") DO NOTHING;

-- Backfill: realtime_prune_state
INSERT INTO "system_cursors" ("namespace", "scope_key", "timestamp_value", "updated_at")
SELECT 'realtime_prune', "id", "pruned_at", "pruned_at"
FROM "realtime_prune_state"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;

-- Backfill: entity_link_backfill_states
INSERT INTO "system_cursors" ("namespace", "scope_key", "cursor_text", "metadata", "updated_at")
SELECT
    'entity_link_backfill',
    "id",
    "cursor"::text,
    jsonb_build_object(
        'examined', "examined",
        'projected', "projected",
        'passes', "passes"
    ),
    "updated_at"
FROM "entity_link_backfill_states"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;

-- Backfill: knowledge_change_journal_floor
INSERT INTO "system_cursors" ("namespace", "scope_key", "value_bigint", "updated_at")
SELECT 'knowledge_change_journal_floor', 'global', "floor_seq", "updated_at"
FROM "knowledge_change_journal_floor"
WHERE "id" = 1
ON CONFLICT ("namespace", "scope_key") DO NOTHING;

-- Backfill: uoa_revocation_feed_states
INSERT INTO "system_cursors" ("namespace", "scope_key", "cursor_text", "timestamp_value", "metadata", "updated_at")
SELECT
    'uoa_revocation_feed',
    "client_domain",
    "cursor",
    "last_success_at",
    jsonb_build_object(
        'reconciliationCursor', "reconciliation_cursor"::text,
        'reconciliationStarted', CASE WHEN "reconciliation_started" IS NOT NULL THEN to_char("reconciliation_started" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'checkpointCursor', "checkpoint_cursor"
    ),
    "updated_at"
FROM "uoa_revocation_feed_states"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;

-- Backfill: local_inference_host_sequences
INSERT INTO "system_cursors" ("namespace", "scope_key", "group_key", "value_bigint", "updated_at")
SELECT
    'local_inference_host_sequence',
    "host_id"::text || ':' || "purpose",
    "host_id"::text,
    "last_sequence",
    "updated_at"
FROM "local_inference_host_sequences"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;

-- Backfill: local_inference_policy_versions
INSERT INTO "system_cursors" ("namespace", "scope_key", "value_bigint", "updated_at")
SELECT
    'local_inference_policy_version',
    "organization_id"::text,
    "version"::bigint,
    "updated_at"
FROM "local_inference_policy_versions"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;

-- Drop consolidated cursor tables
DROP TABLE "push_registration_generations";
DROP TABLE "realtime_prune_state";
DROP TABLE "entity_link_backfill_states";
DROP TABLE "knowledge_change_journal_floor";
DROP TABLE "uoa_revocation_feed_states";
DROP TABLE "local_inference_host_sequences";
DROP TABLE "local_inference_policy_versions";

-- Drop verified unused/retired tables and unused enum
DROP TABLE "personal_agent_core_overlays";
DROP TABLE "billing_attention_reconciliations";
DROP TABLE "budget_reservations";
DROP TABLE "agent_name_remediations";
DROP TYPE "InferenceStageRole";

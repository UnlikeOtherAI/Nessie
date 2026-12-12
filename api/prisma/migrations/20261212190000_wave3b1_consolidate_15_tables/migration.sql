-- Wave 3B1: Consolidate 15 zero-trigger tables (-15 net tables, 506 -> 491; -1 unused enum)
--
-- Parent-inlined (3):
--   1. agent_template_releases       -> agent_templates.releases (JSONB)
--   2. inference_credential_bindings -> inference_providers.credential_bindings (JSONB)
--   3. site_agent_host_turns         -> site_agent_host_conversations.(turns JSONB, client_turn_ids UUID[] GIN)
--
-- Consolidated into operation_receipts (11):
--   4. document_research
--   5. mandatory_action_requirements
--   6. dashboard_embed_placements
--   7. executor_folder_sync_uploads
--   8. mcp_oauth_clients
--   9. email_sender_rules
--  10. named_email_signatures
--  11. finance_bank_provider_customers (+ partial unique index on (scope_id, input_hash))
--  12. temporary_context_sessions
--  13. product_webhook_secrets
--  14. user_statuses
--
-- Consolidated into ephemeral_auth_tokens (1):
--  15. site_agent_page_observations
--
-- Plus drop 1 unused PG enum: AgentTodoStepStatus

-- ============================================================================
-- 1. agent_template_releases -> agent_templates.releases
-- ============================================================================
ALTER TABLE "agent_templates"
  ADD COLUMN IF NOT EXISTS "releases" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "agent_templates" t
SET "releases" = COALESCE(src.items, '[]'::jsonb)
FROM (
  SELECT
    r."template_id",
    jsonb_agg(
      jsonb_build_object(
        'id', r."id"::text,
        'number', r."number",
        'package', r."package",
        'digest', r."digest",
        'reviewId', r."review_id"::text,
        'publishedBy', r."published_by",
        'publishedAt', to_char(r."published_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY r."number" ASC
    ) AS items
  FROM "agent_template_releases" r
  GROUP BY r."template_id"
) src
WHERE t."id" = src."template_id";

ALTER TABLE "agent_templates"
  DROP CONSTRAINT IF EXISTS "agent_templates_published_release_id_fkey";

DROP TABLE "agent_template_releases";

-- ============================================================================
-- 2. inference_credential_bindings -> inference_providers.credential_bindings
-- ============================================================================
ALTER TABLE "inference_providers"
  ADD COLUMN IF NOT EXISTS "credential_bindings" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "inference_providers" p
SET "credential_bindings" = COALESCE(src.items, '[]'::jsonb)
FROM (
  SELECT
    b."provider_id",
    jsonb_agg(
      jsonb_build_object(
        'id', b."id"::text,
        'organizationId', b."organization_id"::text,
        'providerId', b."provider_id"::text,
        'label', b."label",
        'authSecretRef', b."auth_secret_ref",
        'createdByActorId', b."created_by_actor_id",
        'revokedAt', CASE WHEN b."revoked_at" IS NULL THEN NULL
          ELSE to_char(b."revoked_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
        'createdAt', to_char(b."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'updatedAt', to_char(b."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY b."created_at" DESC
    ) AS items
  FROM "inference_credential_bindings" b
  GROUP BY b."provider_id"
) src
WHERE p."id" = src."provider_id";

ALTER TABLE "inference_providers"
  DROP CONSTRAINT IF EXISTS "inference_providers_active_credential_binding_id_fkey";

DROP TABLE "inference_credential_bindings";

-- ============================================================================
-- 3. site_agent_host_turns -> site_agent_host_conversations.(turns, client_turn_ids)
-- ============================================================================
ALTER TABLE "site_agent_host_conversations"
  ADD COLUMN IF NOT EXISTS "turns" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "client_turn_ids" UUID[] NOT NULL DEFAULT ARRAY[]::uuid[];

UPDATE "site_agent_host_conversations" c
SET
  "turns" = COALESCE(src.turns, '[]'::jsonb),
  "client_turn_ids" = COALESCE(src.client_turn_ids, ARRAY[]::uuid[])
FROM (
  SELECT
    t."conversation_id",
    jsonb_agg(
      jsonb_build_object(
        'id', t."id"::text,
        'clientTurnId', t."client_turn_id"::text,
        'inputDigest', t."input_digest",
        'userText', t."user_text",
        'status', t."status",
        'instanceId', t."instance_id"::text,
        'sessionRef', t."session_ref",
        'rounds', t."rounds",
        'createdAt', to_char(t."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'updatedAt', to_char(t."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY t."created_at" ASC, t."id" ASC
    ) AS turns,
    array_agg(t."client_turn_id" ORDER BY t."created_at" ASC, t."id" ASC) AS client_turn_ids
  FROM "site_agent_host_turns" t
  GROUP BY t."conversation_id"
) src
WHERE c."id" = src."conversation_id";

CREATE INDEX IF NOT EXISTS "site_agent_host_conversations_client_turn_ids_gin_idx"
  ON "site_agent_host_conversations" USING GIN ("client_turn_ids");

DROP TABLE "site_agent_host_turns";

-- ============================================================================
-- 4. document_research -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "status", "input_hash", "expires_at", "payload", "created_at", "updated_at"
)
SELECT
  'document_research',
  r."extraction_id"::text,
  r."id"::text,
  r."organization_id",
  r."status",
  r."claim_token",
  r."claim_expires_at",
  jsonb_build_object(
    'threadId', r."thread_id"::text,
    'ownerAgentId', r."owner_agent_id"::text,
    'principalUserId', r."principal_user_id"::text,
    'question', r."question",
    'nextSection', r."next_section",
    'reduceLevel', r."reduce_level",
    'reduceIndex', r."reduce_index",
    'summary', r."summary",
    'notes', r."notes"
  ),
  r."created_at",
  r."updated_at"
FROM "document_research" r
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "document_research";

-- ============================================================================
-- 5. mandatory_action_requirements -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "status", "payload", "created_at", "updated_at"
)
SELECT
  'mandatory_action_requirement',
  m."organization_id"::text,
  m."kind" || ':' || m."target_id"::text || ':' || m."scope_type" || ':' || m."scope_id"::text,
  m."organization_id",
  m."target_id"::text,
  jsonb_build_object(
    'id', m."id"::text,
    'kind', m."kind",
    'targetId', m."target_id"::text,
    'catalogEntryId', m."catalog_entry_id"::text,
    'scopeType', m."scope_type",
    'scopeId', m."scope_id"::text,
    'sortOrder', m."sort_order"
  ),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "mandatory_action_requirements" m
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "mandatory_action_requirements";

-- ============================================================================
-- 6. dashboard_embed_placements -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "status", "payload", "created_at", "updated_at"
)
SELECT
  'dashboard_embed_placement',
  p."target_type" || ':' || p."target_id"::text,
  p."id"::text,
  p."organization_id",
  p."mode",
  jsonb_build_object(
    'id', p."id"::text,
    'mode', p."mode",
    'widgetId', p."widget_id"::text,
    'widgetSnapshotId', p."widget_snapshot_id"::text,
    'targetType', p."target_type",
    'targetId', p."target_id"::text,
    'createdBy', p."created_by"
  ),
  p."created_at",
  p."created_at"
FROM "dashboard_embed_placements" p
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "dashboard_embed_placements";

-- ============================================================================
-- 7. executor_folder_sync_uploads -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "input_hash", "status", "expires_at", "payload", "created_at", "updated_at"
)
SELECT
  'executor_folder_sync_upload',
  u."executor_id"::text,
  u."session_key"::text,
  u."organization_id",
  u."digest",
  CASE WHEN u."completed_at" IS NULL THEN 'active' ELSE 'completed' END,
  u."expires_at",
  jsonb_build_object(
    'id', u."id"::text,
    'intent', u."intent",
    'filename', u."filename",
    'mime', u."mime",
    'byteLength', u."byte_length"::text,
    'partSize', u."part_size",
    'partCount', u."part_count",
    'partsReceived', to_jsonb(u."parts_received"),
    'partDigests', u."part_digests",
    'storageUploadId', u."storage_upload_id",
    'storageKey', u."storage_key",
    'completedAt', CASE WHEN u."completed_at" IS NULL THEN NULL
      ELSE to_char(u."completed_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
    'result', u."result"
  ),
  u."created_at",
  u."updated_at"
FROM "executor_folder_sync_uploads" u
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "executor_folder_sync_uploads";

-- ============================================================================
-- 8. mcp_oauth_clients -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "payload", "created_at", "updated_at"
)
SELECT
  'mcp_oauth_client',
  c."organization_id"::text,
  c."issuer",
  c."organization_id",
  jsonb_build_object(
    'id', c."id"::text,
    'clientId', c."client_id",
    'clientSecretRef', c."client_secret_ref",
    'redirectUris', to_jsonb(c."redirect_uris"),
    'metadata', c."metadata"
  ),
  c."created_at",
  c."updated_at"
FROM "mcp_oauth_clients" c
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "mcp_oauth_clients";

-- ============================================================================
-- 9. email_sender_rules -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "status", "payload", "created_at", "updated_at"
)
SELECT
  'email_sender_rule',
  r."mailbox_id"::text,
  r."address",
  r."verdict",
  '{}'::jsonb,
  r."created_at",
  r."created_at"
FROM "email_sender_rules" r
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "email_sender_rules";

-- ============================================================================
-- 10. named_email_signatures -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "status", "payload", "created_at", "updated_at"
)
SELECT
  'named_email_signature',
  s."organization_id"::text,
  s."id"::text,
  s."organization_id",
  s."team_id"::text,
  jsonb_build_object(
    'teamId', s."team_id"::text,
    'name', s."name",
    'bodyMarkdown', s."body_markdown",
    'design', s."design",
    'attachmentIds', to_jsonb(s."attachment_ids")
  ),
  s."updated_at",
  s."updated_at"
FROM "named_email_signatures" s
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "named_email_signatures";

-- ============================================================================
-- 11. finance_bank_provider_customers -> operation_receipts (+ partial unique idx)
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "input_hash",
  "payload", "created_at", "updated_at"
)
SELECT
  'finance_bank_provider_customer',
  c."provider_scope",
  c."user_id"::text,
  c."customer_id",
  jsonb_build_object('credential', c."credential"),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "finance_bank_provider_customers" c
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS "operation_receipts_fin_bank_customer_key"
  ON "operation_receipts" ("scope_id", "input_hash")
  WHERE "scope_kind" = 'finance_bank_provider_customer' AND "input_hash" IS NOT NULL;

DROP TABLE "finance_bank_provider_customers";

-- ============================================================================
-- 12. temporary_context_sessions -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "status", "payload", "created_at", "updated_at"
)
SELECT
  'temporary_context_session',
  s."organization_id"::text,
  s."id"::text,
  s."organization_id",
  CASE WHEN s."dropped_at" IS NULL THEN 'active' ELSE 'dropped' END,
  jsonb_build_object(
    'agentId', s."agent_id"::text,
    'runId', s."run_id"::text,
    'threadId', s."thread_id"::text,
    'title', s."title",
    'toolIds', s."tool_ids",
    'createdByActorType', s."created_by_actor_type",
    'createdByActorId', s."created_by_actor_id",
    'droppedAt', CASE WHEN s."dropped_at" IS NULL THEN NULL
      ELSE to_char(s."dropped_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
  ),
  s."created_at",
  s."updated_at"
FROM "temporary_context_sessions" s
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "temporary_context_sessions";

-- ============================================================================
-- 13. product_webhook_secrets -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "payload", "created_at", "updated_at"
)
SELECT
  'product_webhook_secret',
  s."product_slug",
  s."organization_id"::text,
  s."organization_id",
  jsonb_build_object(
    'id', s."id"::text,
    'ciphertext', s."ciphertext",
    'iv', s."iv",
    'authTag', s."auth_tag"
  ),
  s."created_at",
  s."updated_at"
FROM "product_webhook_secrets" s
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "product_webhook_secrets";

-- ============================================================================
-- 14. user_statuses -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "status", "payload", "created_at", "updated_at"
)
SELECT
  'user_status',
  s."organization_id"::text || ':' || s."user_id"::text,
  s."id"::text,
  s."organization_id",
  CASE WHEN s."is_active" THEN 'active' ELSE 'inactive' END,
  jsonb_build_object(
    'userId', s."user_id"::text,
    'label', s."label",
    'emoji', s."emoji",
    'isActive', s."is_active",
    'clearAfterMinutes', s."clear_after_minutes",
    'manualExpiresAt', CASE WHEN s."manual_expires_at" IS NULL THEN NULL
      ELSE to_char(s."manual_expires_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
    'agentEnabled', s."agent_enabled",
    'agentInstructions', s."agent_instructions",
    'schedules', s."schedules",
    'rules', s."rules"
  ),
  s."created_at",
  s."updated_at"
FROM "user_statuses" s
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "user_statuses";

-- ============================================================================
-- 15. site_agent_page_observations -> ephemeral_auth_tokens
-- ============================================================================
INSERT INTO "ephemeral_auth_tokens" (
  "kind", "lookup_key", "subject_id", "organization_id", "user_id",
  "payload", "expires_at", "created_at"
)
SELECT
  'site_agent_page_observation',
  o."installation_id"::text || ':' || o."session_id" || ':' || o."instance_id"::text,
  o."installation_id"::text,
  o."organization_id",
  o."user_id",
  jsonb_build_object(
    'id', o."id"::text,
    'sessionId', o."session_id",
    'instanceId', o."instance_id"::text,
    'teamId', o."team_id"::text,
    'tokenVersion', o."token_version",
    'externalSubjectRef', o."external_subject_ref",
    'pageEpoch', o."page_epoch"::text,
    'routeTemplate', o."route_template",
    'snapshotHash', o."snapshot_hash",
    'capabilityFingerprint', o."capability_fingerprint",
    'toolNames', to_jsonb(o."tool_names")
  ),
  o."expires_at",
  CURRENT_TIMESTAMP
FROM "site_agent_page_observations" o
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

DROP TABLE "site_agent_page_observations";

-- ============================================================================
-- 16. Drop unused enum AgentTodoStepStatus
-- ============================================================================
DROP TYPE IF EXISTS "AgentTodoStepStatus";

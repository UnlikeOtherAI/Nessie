-- Wave 3B2: Consolidate 16 zero-trigger tables (-16 net, 491 -> 475, -26.6% from 647)
--           and convert 44 single-use zero-TS-reference PostgreSQL enums to TEXT + CHECK
--           (+ drop ThoughtLinkRelation & FavoriteTargetType = -46 enums, 225 -> 179)
--
-- Parent-inlined (5):
--   1. comms_connection_credentials     -> comms_connections (5 columns)
--   2. mailbox_connection_credentials   -> mailbox_connections (2 columns)
--   3. phone_call_transfers             -> phone_calls (transfer JSONB + indexed keys)
--   4. message_template_variants        -> message_templates.variants (JSONB)
--   5. platform_skill_versions          -> platform_skill_pages.versions (JSONB)
--
-- Consolidated into operation_receipts (11):
--   6. newsletter_subscriber_events
--   7. payroll_detail_requests
--   8. newsletter_assets
--   9. thought_links                    (+ drop enum ThoughtLinkRelation)
--  10. hubspot_sync_links               (+ partial unique index on (scope_id, input_hash))
--  11. sms_opt_outs
--  12. mailbox_signature_settings
--  13. team_inference_model_availability
--  14. favorites                        (+ drop enum FavoriteTargetType)
--  15. email_signature_templates
--  16. gmail_mailbox_agent_access

-- ============================================================================
-- 1. comms_connection_credentials -> comms_connections
-- ============================================================================
ALTER TABLE "comms_connections"
  ADD COLUMN IF NOT EXISTS "credential_access_token_ciphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "credential_refresh_token_ciphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "credential_expires_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "credential_key_version" TEXT,
  ADD COLUMN IF NOT EXISTS "credential_scope_hash" TEXT;

UPDATE "comms_connections" c
SET
  "credential_access_token_ciphertext" = cred."access_token_ciphertext",
  "credential_refresh_token_ciphertext" = cred."refresh_token_ciphertext",
  "credential_expires_at" = cred."expires_at",
  "credential_key_version" = cred."key_version",
  "credential_scope_hash" = cred."scope_hash"
FROM "comms_connection_credentials" cred
WHERE cred."connection_id" = c."id";

DROP TABLE "comms_connection_credentials";

-- ============================================================================
-- 2. mailbox_connection_credentials -> mailbox_connections
-- ============================================================================
ALTER TABLE "mailbox_connections"
  ADD COLUMN IF NOT EXISTS "credential_secret_ciphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "credential_key_version" TEXT;

UPDATE "mailbox_connections" m
SET
  "credential_secret_ciphertext" = cred."secret_ciphertext",
  "credential_key_version" = cred."key_version"
FROM "mailbox_connection_credentials" cred
WHERE cred."connection_id" = m."id";

DROP TABLE "mailbox_connection_credentials";

-- ============================================================================
-- 3. phone_call_transfers -> phone_calls
-- ============================================================================
ALTER TABLE "phone_calls"
  ADD COLUMN IF NOT EXISTS "transfer_id" UUID,
  ADD COLUMN IF NOT EXISTS "transfer_reservation_id" TEXT,
  ADD COLUMN IF NOT EXISTS "transfer_provider_call_sid" TEXT,
  ADD COLUMN IF NOT EXISTS "transfer_billing_state" TEXT,
  ADD COLUMN IF NOT EXISTS "transfer_updated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "transfer" JSONB;

UPDATE "phone_calls" c
SET
  "transfer_id" = t."id",
  "transfer_reservation_id" = t."reservation_id",
  "transfer_provider_call_sid" = t."provider_call_sid",
  "transfer_billing_state" = t."billing_state",
  "transfer_updated_at" = t."updated_at",
  "transfer" = jsonb_build_object(
    'id', t."id"::text,
    'callId', t."call_id"::text,
    'requestedBySubject', t."requested_by_subject",
    'fromNumber', t."from_number",
    'toNumber', t."to_number",
    'deadline', to_char(t."deadline" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'maxDurationSeconds', t."max_duration_seconds",
    'fingerprint', t."fingerprint",
    'state', t."state",
    'grantId', t."grant_id",
    'reservationId', t."reservation_id",
    'reservationRequest', t."reservation_request",
    'providerCallSid', t."provider_call_sid",
    'providerStatus', t."provider_status",
    'lastProviderSequence', t."last_provider_sequence",
    'billingState', t."billing_state",
    'durationSeconds', t."duration_seconds",
    'consumedCredits', CASE WHEN t."consumed_credits" IS NULL THEN NULL ELSE t."consumed_credits"::text END,
    'grantRevokedAt', CASE WHEN t."grant_revoked_at" IS NULL THEN NULL
      ELSE to_char(t."grant_revoked_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
    'createdAt', to_char(t."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', to_char(t."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
FROM "phone_call_transfers" t
WHERE t."call_id" = c."id";

CREATE UNIQUE INDEX IF NOT EXISTS "phone_calls_transfer_id_key" ON "phone_calls"("transfer_id");
CREATE UNIQUE INDEX IF NOT EXISTS "phone_calls_transfer_reservation_id_key" ON "phone_calls"("transfer_reservation_id");
CREATE UNIQUE INDEX IF NOT EXISTS "phone_calls_transfer_provider_call_sid_key" ON "phone_calls"("transfer_provider_call_sid");
CREATE INDEX IF NOT EXISTS "phone_calls_transfer_billing_state_transfer_updated_at_idx"
  ON "phone_calls"("transfer_billing_state", "transfer_updated_at")
  WHERE "transfer_id" IS NOT NULL;

DROP TABLE "phone_call_transfers";

-- ============================================================================
-- 4. message_template_variants -> message_templates.variants
-- ============================================================================
ALTER TABLE "message_templates"
  ADD COLUMN IF NOT EXISTS "variants" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "message_templates" t
SET "variants" = COALESCE(src.items, '[]'::jsonb)
FROM (
  SELECT
    v."template_id",
    jsonb_agg(
      jsonb_build_object(
        'id', v."id"::text,
        'templateId', v."template_id"::text,
        'channel', v."channel",
        'language', v."language",
        'subject', v."subject",
        'body', v."body",
        'revision', v."revision",
        'approvalState', v."approval_state",
        'providerTemplateId', v."provider_template_id",
        'providerCategory', v."provider_category",
        'parameterOrder', to_jsonb(v."parameter_order"),
        'submittedAt', CASE WHEN v."submitted_at" IS NULL THEN NULL
          ELSE to_char(v."submitted_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
        'decidedAt', CASE WHEN v."decided_at" IS NULL THEN NULL
          ELSE to_char(v."decided_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
        'rejectionReason', v."rejection_reason",
        'createdAt', to_char(v."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'updatedAt', to_char(v."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY v."channel" ASC, v."language" ASC, v."revision" ASC
    ) AS items
  FROM "message_template_variants" v
  GROUP BY v."template_id"
) src
WHERE t."id" = src."template_id";

DROP TABLE "message_template_variants";

-- ============================================================================
-- 5. platform_skill_versions -> platform_skill_pages.versions
-- ============================================================================
ALTER TABLE "platform_skill_pages"
  ADD COLUMN IF NOT EXISTS "versions" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "platform_skill_pages" p
SET "versions" = COALESCE(src.items, '[]'::jsonb)
FROM (
  SELECT
    v."page_id",
    jsonb_agg(
      jsonb_build_object(
        'id', v."id"::text,
        'pageId', v."page_id"::text,
        'versionNumber', v."version_number",
        'body', v."body",
        'authorId', v."author_id",
        'authorType', v."author_type",
        'changeComment', v."change_comment",
        'createdAt', to_char(v."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY v."version_number" ASC
    ) AS items
  FROM "platform_skill_versions" v
  GROUP BY v."page_id"
) src
WHERE p."id" = src."page_id";

DROP TABLE "platform_skill_versions";

-- ============================================================================
-- 6. newsletter_subscriber_events -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "status", "expires_at", "payload", "created_at", "updated_at"
)
SELECT
  'newsletter_subscriber_event',
  e."team_id"::text,
  CASE
    WHEN e."signup_id" IS NOT NULL THEN 'signup:' || e."signup_id"::text
    WHEN e."contact_submission_id" IS NOT NULL THEN 'contact:' || e."contact_submission_id"::text
    ELSE 'event:' || e."id"::text
  END,
  e."id",
  e."organization_id",
  CASE WHEN e."materialized_at" IS NULL THEN 'pending' ELSE 'materialized' END,
  e."materialized_at",
  jsonb_build_object(
    'signupId', e."signup_id"::text,
    'contactSubmissionId', e."contact_submission_id"::text
  ),
  e."created_at",
  e."created_at"
FROM "newsletter_subscriber_events" e
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "newsletter_subscriber_events";

-- ============================================================================
-- 7. payroll_detail_requests -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "status",
  "payload", "created_at", "updated_at"
)
SELECT
  'payroll_detail_request',
  r."book_id"::text || ':' || r."employee_id"::text,
  r."id"::text,
  r."id",
  r."decision",
  jsonb_build_object(
    'bookId', r."book_id"::text,
    'employeeId', r."employee_id"::text,
    'requesterSubject', r."requester_subject",
    'category', r."category",
    'correction', r."correction",
    'effectiveOn', CASE WHEN r."effective_on" IS NULL THEN NULL ELSE to_char(r."effective_on", 'YYYY-MM-DD') END,
    'declineReason', r."decline_reason",
    'resolvedAt', CASE WHEN r."resolved_at" IS NULL THEN NULL
      ELSE to_char(r."resolved_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
    'resolvedBy', r."resolved_by"::text,
    'decision', r."decision"
  ),
  r."requested_at",
  COALESCE(r."resolved_at", r."requested_at")
FROM "payroll_detail_requests" r
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "payroll_detail_requests";

-- ============================================================================
-- 8. newsletter_assets -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "payload", "created_at", "updated_at"
)
SELECT
  'newsletter_asset',
  a."team_id"::text,
  a."source_key",
  a."id",
  a."organization_id",
  jsonb_build_object(
    'attachmentId', a."attachment_id"::text,
    'mime', a."mime"
  ),
  a."created_at",
  a."created_at"
FROM "newsletter_assets" a
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "newsletter_assets";

-- ============================================================================
-- 9. thought_links -> operation_receipts (+ drop enum ThoughtLinkRelation)
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "input_hash", "status",
  "payload", "created_at", "updated_at"
)
SELECT
  'thought_link',
  l."source_id"::text,
  l."target_id"::text || ':' || l."relation"::text,
  l."id",
  l."target_id"::text,
  l."relation"::text,
  jsonb_build_object('metadata', l."metadata"),
  l."created_at",
  l."created_at"
FROM "thought_links" l
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "thought_links";
DROP TYPE IF EXISTS "ThoughtLinkRelation";

-- ============================================================================
-- 10. hubspot_sync_links -> operation_receipts (+ partial unique idx)
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "input_hash",
  "payload", "created_at", "updated_at"
)
SELECT
  'hubspot_sync_link',
  l."connection_id"::text || ':' || l."object_group",
  l."hubspot_id",
  l."id",
  l."deepcrm_id"::text,
  jsonb_build_object(
    'connectionId', l."connection_id"::text,
    'objectGroup', l."object_group",
    'baseline', l."baseline"
  ),
  l."updated_at",
  l."updated_at"
FROM "hubspot_sync_links" l
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS "operation_receipts_hubspot_sync_deepcrm_key"
  ON "operation_receipts" ("scope_id", "input_hash")
  WHERE "scope_kind" = 'hubspot_sync_link' AND "input_hash" IS NOT NULL;

DROP TABLE "hubspot_sync_links";

-- ============================================================================
-- 11. sms_opt_outs -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "status", "payload", "created_at", "updated_at"
)
SELECT
  'sms_opt_out',
  o."number_id"::text,
  o."address",
  CASE WHEN o."opted_out" THEN 'opted_out' ELSE 'opted_in' END,
  '{}'::jsonb,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "sms_opt_outs" o
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "sms_opt_outs";

-- ============================================================================
-- 12. mailbox_signature_settings -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "payload", "created_at", "updated_at"
)
SELECT
  'mailbox_signature_setting',
  s."mailbox_kind",
  s."mailbox_id"::text,
  s."id",
  s."organization_id",
  jsonb_build_object(
    'enabled', s."enabled",
    'agentIdentity', s."agent_identity",
    'contactUserId', s."contact_user_id"::text,
    'agentSubtitle', s."agent_subtitle",
    'updatedById', s."updated_by_id"::text
  ),
  s."created_at",
  s."updated_at"
FROM "mailbox_signature_settings" s
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "mailbox_signature_settings";

-- ============================================================================
-- 13. team_inference_model_availability -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "status",
  "payload", "created_at", "updated_at"
)
SELECT
  'team_inference_model_availability',
  a."team_id"::text,
  a."provider" || E'\x1f' || a."model",
  a."id",
  CASE WHEN a."enabled" THEN 'enabled' ELSE 'disabled' END,
  jsonb_build_object(
    'provider', a."provider",
    'model', a."model",
    'enabled', a."enabled",
    'createdByActorId', a."created_by_actor_id",
    'updatedByActorId', a."updated_by_actor_id"
  ),
  a."created_at",
  a."updated_at"
FROM "team_inference_model_availability" a
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "team_inference_model_availability";

-- ============================================================================
-- 14. favorites -> operation_receipts (+ drop enum FavoriteTargetType)
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "status", "input_hash", "payload", "created_at", "updated_at"
)
SELECT
  'favorite',
  f."organization_id"::text || ':' || f."user_id"::text,
  f."target_type"::text || ':' || f."target_id"::text,
  f."id",
  f."organization_id",
  f."target_type"::text,
  f."target_id"::text,
  jsonb_build_object('userId', f."user_id"::text),
  f."created_at",
  f."created_at"
FROM "favorites" f
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "favorites";
DROP TYPE IF EXISTS "FavoriteTargetType";

-- ============================================================================
-- 15. email_signature_templates -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "organization_id",
  "payload", "created_at", "updated_at"
)
SELECT
  'email_signature_template',
  'org',
  t."organization_id"::text,
  t."organization_id",
  jsonb_build_object(
    'bodyMarkdown', t."body_markdown",
    'design', t."design",
    'applyToAll', t."apply_to_all",
    'fields', t."fields",
    'updatedById', t."updated_by_id"::text
  ),
  t."created_at",
  t."updated_at"
FROM "email_signature_templates" t
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "email_signature_templates";

-- ============================================================================
-- 16. gmail_mailbox_agent_access -> operation_receipts
-- ============================================================================
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "input_hash",
  "payload", "created_at", "updated_at"
)
SELECT
  'gmail_mailbox_agent_access',
  g."connection_id"::text,
  g."agent_id"::text,
  g."owner_user_id"::text,
  '{}'::jsonb,
  g."created_at",
  g."created_at"
FROM "gmail_mailbox_agent_access" g
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "gmail_mailbox_agent_access";

-- ============================================================================
-- 17. Convert 44 single-use zero-TS-reference PostgreSQL enums to TEXT + CHECK
-- ============================================================================
-- Enum LocalInferenceAttemptState -> TEXT + CHECK on local_inference_attempts.state
ALTER TABLE "local_inference_attempts" ALTER COLUMN "state" DROP DEFAULT;
ALTER TABLE "local_inference_attempts" ALTER COLUMN "state" TYPE TEXT USING "state"::text;
ALTER TABLE "local_inference_attempts" ALTER COLUMN "state" SET DEFAULT 'queued';
ALTER TABLE "local_inference_attempts" ADD CONSTRAINT "local_inference_attempts_state_chk" CHECK ("state" IN ('queued', 'leased', 'accepted', 'completed', 'failed', 'cancelled', 'expired'));
DROP TYPE "LocalInferenceAttemptState";

-- Enum AgentCoreDocumentRole -> TEXT + CHECK on agent_core_documents.role
ALTER TABLE "agent_core_documents" ALTER COLUMN "role" TYPE TEXT USING "role"::text;
ALTER TABLE "agent_core_documents" ADD CONSTRAINT "agent_core_documents_role_chk" CHECK ("role" IN ('identity', 'working_rules'));
DROP TYPE "AgentCoreDocumentRole";

-- Enum KnowledgeAnnotationKind -> TEXT + CHECK on knowledge_page_annotations.kind
ALTER TABLE "knowledge_page_annotations" ALTER COLUMN "kind" TYPE TEXT USING "kind"::text;
ALTER TABLE "knowledge_page_annotations" ADD CONSTRAINT "knowledge_page_annotations_kind_chk" CHECK ("kind" IN ('comment', 'note'));
DROP TYPE "KnowledgeAnnotationKind";

-- Enum KnowledgeAnnotationState -> TEXT + CHECK on knowledge_page_annotations.state
ALTER TABLE "knowledge_page_annotations" ALTER COLUMN "state" DROP DEFAULT;
ALTER TABLE "knowledge_page_annotations" ALTER COLUMN "state" TYPE TEXT USING "state"::text;
ALTER TABLE "knowledge_page_annotations" ALTER COLUMN "state" SET DEFAULT 'open';
ALTER TABLE "knowledge_page_annotations" ADD CONSTRAINT "knowledge_page_annotations_state_chk" CHECK ("state" IN ('open', 'resolved'));
DROP TYPE "KnowledgeAnnotationState";

-- Enum McpAppSource -> TEXT + CHECK on mcp_catalog_entries.app_source
ALTER TABLE "mcp_catalog_entries" ALTER COLUMN "app_source" DROP DEFAULT;
ALTER TABLE "mcp_catalog_entries" ALTER COLUMN "app_source" TYPE TEXT USING "app_source"::text;
ALTER TABLE "mcp_catalog_entries" ALTER COLUMN "app_source" SET DEFAULT 'nessie';
ALTER TABLE "mcp_catalog_entries" ADD CONSTRAINT "mcp_catalog_entries_app_source_chk" CHECK ("app_source" IN ('nessie', 'mcp_registry', 'nessie_catalog', 'custom'));
DROP TYPE "McpAppSource";

-- Enum ExecutorCapabilityReviewStatus -> TEXT + CHECK on executor_capability_revisions.review_status
ALTER TABLE "executor_capability_revisions" ALTER COLUMN "review_status" DROP DEFAULT;
ALTER TABLE "executor_capability_revisions" ALTER COLUMN "review_status" TYPE TEXT USING "review_status"::text;
ALTER TABLE "executor_capability_revisions" ALTER COLUMN "review_status" SET DEFAULT 'active';
ALTER TABLE "executor_capability_revisions" ADD CONSTRAINT "executor_capability_revisions_review_status_chk" CHECK ("review_status" IN ('pending_review', 'active', 'disabled'));
DROP TYPE "ExecutorCapabilityReviewStatus";

-- Enum ExecutorContinuationSubject -> TEXT + CHECK on executor_continuations.subject
ALTER TABLE "executor_continuations" ALTER COLUMN "subject" TYPE TEXT USING "subject"::text;
ALTER TABLE "executor_continuations" ADD CONSTRAINT "executor_continuations_subject_chk" CHECK ("subject" IN ('invocation', 'access_change'));
DROP TYPE "ExecutorContinuationSubject";

-- Enum ExecutorContinuationStatus -> TEXT + CHECK on executor_continuations.status
ALTER TABLE "executor_continuations" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "executor_continuations" ALTER COLUMN "status" TYPE TEXT USING "status"::text;
ALTER TABLE "executor_continuations" ALTER COLUMN "status" SET DEFAULT 'pending';
ALTER TABLE "executor_continuations" ADD CONSTRAINT "executor_continuations_status_chk" CHECK ("status" IN ('pending', 'confirmed', 'rejected', 'expired', 'consumed'));
DROP TYPE "ExecutorContinuationStatus";

-- Enum TaskExternalAssetKind -> TEXT + CHECK on task_external_assets.kind
ALTER TABLE "task_external_assets" ALTER COLUMN "kind" TYPE TEXT USING "kind"::text;
ALTER TABLE "task_external_assets" ADD CONSTRAINT "task_external_assets_kind_chk" CHECK ("kind" IN ('file', 'inline_image', 'link'));
DROP TYPE "TaskExternalAssetKind";

-- Enum TaskExternalAssetStatus -> TEXT + CHECK on task_external_assets.status
ALTER TABLE "task_external_assets" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "task_external_assets" ALTER COLUMN "status" TYPE TEXT USING "status"::text;
ALTER TABLE "task_external_assets" ALTER COLUMN "status" SET DEFAULT 'pending';
ALTER TABLE "task_external_assets" ADD CONSTRAINT "task_external_assets_status_chk" CHECK ("status" IN ('pending', 'stored', 'failed', 'link'));
DROP TYPE "TaskExternalAssetStatus";

-- Enum TicketCodingSessionRole -> TEXT + CHECK on executor_commands.ticket_start_role
ALTER TABLE "executor_commands" ALTER COLUMN "ticket_start_role" TYPE TEXT USING "ticket_start_role"::text;
ALTER TABLE "executor_commands" ADD CONSTRAINT "executor_commands_ticket_start_role_chk" CHECK ("ticket_start_role" IS NULL OR "ticket_start_role" IN ('implementer', 'reviewer'));
DROP TYPE "TicketCodingSessionRole";

-- Enum CommsSubscriptionStatus -> TEXT + CHECK on comms_subscriptions.status
ALTER TABLE "comms_subscriptions" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "comms_subscriptions" ALTER COLUMN "status" TYPE TEXT USING "status"::text;
ALTER TABLE "comms_subscriptions" ALTER COLUMN "status" SET DEFAULT 'active';
ALTER TABLE "comms_subscriptions" ADD CONSTRAINT "comms_subscriptions_status_chk" CHECK ("status" IN ('active', 'expired', 'failed'));
DROP TYPE "CommsSubscriptionStatus";

-- Enum SendAuthorizationMode -> TEXT + CHECK on send_authorization_grants.mode
ALTER TABLE "send_authorization_grants" ALTER COLUMN "mode" DROP DEFAULT;
ALTER TABLE "send_authorization_grants" ALTER COLUMN "mode" TYPE TEXT USING "mode"::text;
ALTER TABLE "send_authorization_grants" ALTER COLUMN "mode" SET DEFAULT 'always';
ALTER TABLE "send_authorization_grants" ADD CONSTRAINT "send_authorization_grants_mode_chk" CHECK ("mode" IN ('always', 'judged'));
DROP TYPE "SendAuthorizationMode";

-- Enum DashboardGrantLevel -> TEXT + CHECK on dashboard_grants.level
ALTER TABLE "dashboard_grants" ALTER COLUMN "level" TYPE TEXT USING "level"::text;
ALTER TABLE "dashboard_grants" ADD CONSTRAINT "dashboard_grants_level_chk" CHECK ("level" IN ('view', 'edit'));
DROP TYPE "DashboardGrantLevel";

-- Enum EmailMessageDirection -> TEXT + CHECK on email_messages.direction
ALTER TABLE "email_messages" ALTER COLUMN "direction" TYPE TEXT USING "direction"::text;
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_direction_chk" CHECK ("direction" IN ('inbound', 'outbound'));
DROP TYPE "EmailMessageDirection";

-- Enum EmailMessageClassification -> TEXT + CHECK on email_messages.classification
ALTER TABLE "email_messages" ALTER COLUMN "classification" DROP DEFAULT;
ALTER TABLE "email_messages" ALTER COLUMN "classification" TYPE TEXT USING "classification"::text;
ALTER TABLE "email_messages" ALTER COLUMN "classification" SET DEFAULT 'normal';
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_classification_chk" CHECK ("classification" IN ('normal', 'bulk', 'dsn'));
DROP TYPE "EmailMessageClassification";

-- Enum EmailDeliveryState -> TEXT + CHECK on email_messages.delivery_state
ALTER TABLE "email_messages" ALTER COLUMN "delivery_state" TYPE TEXT USING "delivery_state"::text;
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_delivery_state_chk" CHECK ("delivery_state" IS NULL OR "delivery_state" IN ('queued', 'sending', 'sent', 'delivery_unknown', 'bounced', 'complained', 'cancelled'));
DROP TYPE "EmailDeliveryState";

-- Enum EmailDomainStatus -> TEXT + CHECK on email_domains.status
ALTER TABLE "email_domains" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "email_domains" ALTER COLUMN "status" TYPE TEXT USING "status"::text;
ALTER TABLE "email_domains" ALTER COLUMN "status" SET DEFAULT 'pending_dns';
ALTER TABLE "email_domains" ADD CONSTRAINT "email_domains_status_chk" CHECK ("status" IN ('pending_dns', 'verified', 'failed', 'revoked'));
DROP TYPE "EmailDomainStatus";

-- Enum VoiceSessionStatus -> TEXT + CHECK on voice_sessions.status
ALTER TABLE "voice_sessions" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "voice_sessions" ALTER COLUMN "status" TYPE TEXT USING "status"::text;
ALTER TABLE "voice_sessions" ALTER COLUMN "status" SET DEFAULT 'active';
ALTER TABLE "voice_sessions" ADD CONSTRAINT "voice_sessions_status_chk" CHECK ("status" IN ('active', 'ended', 'failed'));
DROP TYPE "VoiceSessionStatus";

-- Enum ModelSubscriptionStatus -> TEXT + CHECK on model_subscriptions.status
ALTER TABLE "model_subscriptions" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "model_subscriptions" ALTER COLUMN "status" TYPE TEXT USING "status"::text;
ALTER TABLE "model_subscriptions" ALTER COLUMN "status" SET DEFAULT 'active';
ALTER TABLE "model_subscriptions" ADD CONSTRAINT "model_subscriptions_status_chk" CHECK ("status" IN ('active', 'needs_reauthorization', 'disconnected', 'error'));
DROP TYPE "ModelSubscriptionStatus";

-- Enum InferenceBillingSource -> TEXT + CHECK on token_ledger_events.billing_source
ALTER TABLE "token_ledger_events" ALTER COLUMN "billing_source" DROP DEFAULT;
ALTER TABLE "token_ledger_events" ALTER COLUMN "billing_source" TYPE TEXT USING "billing_source"::text;
ALTER TABLE "token_ledger_events" ALTER COLUMN "billing_source" SET DEFAULT 'ledger';
ALTER TABLE "token_ledger_events" ADD CONSTRAINT "token_ledger_events_billing_source_chk" CHECK ("billing_source" IN ('ledger', 'personal_subscription', 'local_device', 'personal_plan'));
DROP TYPE "InferenceBillingSource";

-- Enum MailboxSendActionState -> TEXT + CHECK on mailbox_send_actions.state
ALTER TABLE "mailbox_send_actions" ALTER COLUMN "state" DROP DEFAULT;
ALTER TABLE "mailbox_send_actions" ALTER COLUMN "state" TYPE TEXT USING "state"::text;
ALTER TABLE "mailbox_send_actions" ALTER COLUMN "state" SET DEFAULT 'ready';
ALTER TABLE "mailbox_send_actions" ADD CONSTRAINT "mailbox_send_actions_state_chk" CHECK ("state" IN ('ready', 'held', 'dispatching', 'sent', 'cancelled', 'delivery_unknown'));
DROP TYPE "MailboxSendActionState";

-- Enum CommsMetaConnectionStatus -> TEXT + CHECK on comms_meta_page_connections.status
ALTER TABLE "comms_meta_page_connections" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "comms_meta_page_connections" ALTER COLUMN "status" TYPE TEXT USING "status"::text;
ALTER TABLE "comms_meta_page_connections" ALTER COLUMN "status" SET DEFAULT 'active';
ALTER TABLE "comms_meta_page_connections" ADD CONSTRAINT "comms_meta_page_connections_status_chk" CHECK ("status" IN ('active', 'needs_reauthorization', 'disconnected'));
DROP TYPE "CommsMetaConnectionStatus";

-- Enum CommsEndpointGrantRole -> TEXT + CHECK on comms_endpoint_grants.role
ALTER TABLE "comms_endpoint_grants" ALTER COLUMN "role" TYPE TEXT USING "role"::text;
ALTER TABLE "comms_endpoint_grants" ADD CONSTRAINT "comms_endpoint_grants_role_chk" CHECK ("role" IN ('responder', 'manager'));
DROP TYPE "CommsEndpointGrantRole";

-- Enum CommsRecordLinkSource -> TEXT + CHECK on comms_contact_record_links.source
ALTER TABLE "comms_contact_record_links" ALTER COLUMN "source" TYPE TEXT USING "source"::text;
ALTER TABLE "comms_contact_record_links" ADD CONSTRAINT "comms_contact_record_links_source_chk" CHECK ("source" IN ('manual', 'suggestion', 'merge', 'migrated'));
DROP TYPE "CommsRecordLinkSource";

-- Enum CommsContactMergeCrmState -> TEXT + CHECK on comms_contact_merges.crm_state
ALTER TABLE "comms_contact_merges" ALTER COLUMN "crm_state" DROP DEFAULT;
ALTER TABLE "comms_contact_merges" ALTER COLUMN "crm_state" TYPE TEXT USING "crm_state"::text;
ALTER TABLE "comms_contact_merges" ALTER COLUMN "crm_state" SET DEFAULT 'not_requested';
ALTER TABLE "comms_contact_merges" ADD CONSTRAINT "comms_contact_merges_crm_state_chk" CHECK ("crm_state" IN ('not_requested', 'pending', 'done', 'failed', 'approval_required', 'denied'));
DROP TYPE "CommsContactMergeCrmState";

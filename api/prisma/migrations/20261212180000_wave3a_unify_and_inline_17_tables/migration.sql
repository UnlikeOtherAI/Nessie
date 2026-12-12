-- Wave 3A: Cross-cutting unifications (UserReadState, AgentPortrait, CatalogCurationAudit)
-- and 11 zero-trigger 1:1 / bounded inlines (-17 net tables, -1 unused enum).
--
-- Unified tables added (+2):
--   1. user_read_states (WITH fillfactor = 70) <- thread_read_states, message_conversation_read_states, comms_conversation_reads, message_unread_marks (-3 net)
--   2. agent_portraits (retains Attachment FK) <- agent_template_portraits, agent_listing_portraits, personal_assistant_portraits (-2 net)
-- Merged into existing unified tables (-3 net):
--   3. platform_skill_audit -> catalog_curation_audit (subject_kind = 'platform_skill')
--   4. automatic_membership_grants -> operation_receipts (scope_kind = 'automatic_membership_grant')
--   5. workflow_state_entries -> operation_receipts (scope_kind = 'workflow_state_entry')
-- Inlined onto parents (-9 net):
--   6. thought_audit_logs -> thoughts.audit_logs
--   7. comms_conversation_tickets -> tasks.(comms_conversation_id, comms_ticket_meta)
--   8. board_source_connection_credentials -> board_source_connections.(access_token_ciphertext, refresh_token_ciphertext, token_expires_at, credential_key_version, credential_updated_at)
--   9. comms_meta_page_credentials -> comms_meta_page_connections.(page_token_ciphertext, credential_key_version, credential_updated_at)
--  10. kelpie_presentations -> tool_calls.(kelpie_client_id, kelpie_status, kelpie_expires_at, kelpie_presentation)
--  11. knowledge_document_evidence -> knowledge_page_versions.evidence (drops enum KnowledgeDocumentEvidenceSourceType)
--  12. finance_cash_statement_events -> finance_cash_statements.events
--  13. mcp_app_curation_revisions -> mcp_catalog_entries.curation_revisions
--  14. outcome_job_artifacts -> outcome_jobs.artifacts

-- ---------------------------------------------------------------------------
-- 1. user_read_states (WITH fillfactor = 70 for HOT read-cursor updates)
-- ---------------------------------------------------------------------------
CREATE TABLE "user_read_states" (
  "scope_kind" TEXT NOT NULL,
  "scope_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "last_read_at" TIMESTAMP(3),
  "last_read_message_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_read_states_pkey" PRIMARY KEY ("scope_kind", "scope_id", "actor_id")
) WITH (fillfactor = 70);

CREATE INDEX "user_read_states_actor_scope_idx"
  ON "user_read_states" ("actor_id", "scope_kind");

INSERT INTO "user_read_states" ("scope_kind", "scope_id", "actor_id", "last_read_at", "created_at", "updated_at")
SELECT 'thread', "thread_id", "user_id", "last_read_at", "created_at", "updated_at"
FROM "thread_read_states"
ON CONFLICT ("scope_kind", "scope_id", "actor_id") DO NOTHING;

INSERT INTO "user_read_states" ("scope_kind", "scope_id", "actor_id", "last_read_at", "last_read_message_id", "created_at", "updated_at")
SELECT 'message_conversation', "root_message_id", "user_id", "last_read_at", "last_read_message_id", "created_at", "updated_at"
FROM "message_conversation_read_states"
ON CONFLICT ("scope_kind", "scope_id", "actor_id") DO NOTHING;

INSERT INTO "user_read_states" ("scope_kind", "scope_id", "actor_id", "last_read_at", "created_at", "updated_at")
SELECT 'comms_conversation', "conversation_id", "user_id", "last_read_at", "last_read_at", "last_read_at"
FROM "comms_conversation_reads"
ON CONFLICT ("scope_kind", "scope_id", "actor_id") DO NOTHING;

INSERT INTO "user_read_states" ("scope_kind", "scope_id", "actor_id", "created_at", "updated_at")
SELECT 'message_unread', "message_id", "member_id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "message_unread_marks"
ON CONFLICT ("scope_kind", "scope_id", "actor_id") DO NOTHING;

DROP TABLE "thread_read_states";
DROP TABLE "message_conversation_read_states";
DROP TABLE "comms_conversation_reads";
DROP TABLE "message_unread_marks";

-- ---------------------------------------------------------------------------
-- 2. agent_portraits (retains Attachment FK ON DELETE CASCADE)
-- ---------------------------------------------------------------------------
CREATE TABLE "agent_portraits" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "owner_kind" TEXT NOT NULL,
  "owner_id" UUID NOT NULL,
  "member_key" TEXT NOT NULL DEFAULT '',
  "style" TEXT NOT NULL,
  "attachment_id" UUID NOT NULL,
  "background_color" TEXT,
  "origin" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_portraits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_portraits_attachment_id_fkey"
    FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "agent_portraits_owner_member_style_key"
  ON "agent_portraits" ("owner_kind", "owner_id", "member_key", "style");

CREATE INDEX "agent_portraits_attachment_id_idx"
  ON "agent_portraits" ("attachment_id");

CREATE INDEX "agent_portraits_owner_kind_member_key_idx"
  ON "agent_portraits" ("owner_kind", "member_key");

CREATE UNIQUE INDEX "agent_portraits_pa_attachment_key"
  ON "agent_portraits" ("attachment_id")
  WHERE "owner_kind" = 'personal_assistant';

INSERT INTO "agent_portraits" ("id", "owner_kind", "owner_id", "member_key", "style", "attachment_id", "background_color", "origin", "created_at")
SELECT "id", 'template', "template_id", "member_id", "style", "attachment_id", "background_color", "origin", "created_at"
FROM "agent_template_portraits"
ON CONFLICT ("owner_kind", "owner_id", "member_key", "style") DO NOTHING;

INSERT INTO "agent_portraits" ("id", "owner_kind", "owner_id", "member_key", "style", "attachment_id", "background_color", "created_at")
SELECT "id", 'listing', "listing_id", '', "preset", "attachment_id", "background_color", "created_at"
FROM "agent_listing_portraits"
ON CONFLICT ("owner_kind", "owner_id", "member_key", "style") DO NOTHING;

INSERT INTO "agent_portraits" ("owner_kind", "owner_id", "member_key", "style", "attachment_id", "background_color", "created_at")
SELECT 'personal_assistant', "organization_id", "user_id"::text, 'default', "attachment_id", "background_color", CURRENT_TIMESTAMP
FROM "personal_assistant_portraits"
ON CONFLICT ("owner_kind", "owner_id", "member_key", "style") DO NOTHING;

DROP TABLE "agent_template_portraits";
DROP TABLE "agent_listing_portraits";
DROP TABLE "personal_assistant_portraits";

-- ---------------------------------------------------------------------------
-- 3. platform_skill_audit -> catalog_curation_audit
-- ---------------------------------------------------------------------------
INSERT INTO "catalog_curation_audit" ("id", "subject_kind", "subject_id", "actor_id", "action", "details", "created_at")
SELECT
  "id",
  'platform_skill',
  "skill_id",
  "actor_id",
  "action",
  CASE WHEN "page_id" IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('pageId', "page_id") END,
  "created_at"
FROM "platform_skill_audit"
ON CONFLICT ("id") DO NOTHING;

DROP TABLE "platform_skill_audit";

-- ---------------------------------------------------------------------------
-- 4. automatic_membership_grants -> operation_receipts
-- ---------------------------------------------------------------------------
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "status", "expires_at", "payload", "created_at", "updated_at"
)
SELECT
  'automatic_membership_grant',
  "rule_id"::text,
  "uoa_sub",
  "id",
  "outcome",
  "lease_expires_at",
  jsonb_build_object(
    'source', "source",
    'failureReason', "failure_reason",
    'attempts', "attempts"
  ),
  "created_at",
  "updated_at"
FROM "automatic_membership_grants"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "automatic_membership_grants";

-- ---------------------------------------------------------------------------
-- 5. workflow_state_entries -> operation_receipts
-- ---------------------------------------------------------------------------
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id", "input_hash", "payload", "created_at", "updated_at"
)
SELECT
  'workflow_state_entry',
  "workflow_installation_id"::text,
  "state_key",
  "id",
  "organization_id",
  "value_hash",
  jsonb_build_object(
    'value', "value",
    'version', "version",
    'writerAttempt', "writer_attempt",
    'workflowRunId', "workflow_run_id",
    'workflowStepRunId', "workflow_step_run_id"
  ),
  "created_at",
  "updated_at"
FROM "workflow_state_entries"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "workflow_state_entries";

-- ---------------------------------------------------------------------------
-- 6. thought_audit_logs -> thoughts.audit_logs
-- ---------------------------------------------------------------------------
ALTER TABLE "thoughts"
  ADD COLUMN "audit_logs" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "thoughts" t
SET "audit_logs" = sub."logs"
FROM (
  SELECT
    "thought_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id",
        'action', "action",
        'actorType', "actor_type",
        'actorId', "actor_id",
        'diff', "diff",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "created_at", "id"
    ) AS "logs"
  FROM "thought_audit_logs"
  GROUP BY "thought_id"
) sub
WHERE sub."thought_id" = t."id";

DROP TABLE "thought_audit_logs";

-- ---------------------------------------------------------------------------
-- 7. comms_conversation_tickets -> tasks
-- ---------------------------------------------------------------------------
ALTER TABLE "tasks"
  ADD COLUMN "comms_conversation_id" UUID,
  ADD COLUMN "comms_ticket_meta" JSONB;

UPDATE "tasks" t
SET "comms_conversation_id" = ct."conversation_id",
    "comms_ticket_meta" = jsonb_build_object(
      'id', ct."id",
      'fromMessageId', ct."from_message_id",
      'toMessageId', ct."to_message_id",
      'createdByUserId', ct."created_by_user_id",
      'createdAt', to_char(ct."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
FROM "comms_conversation_tickets" ct
WHERE ct."task_id" = t."id";

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_comms_conversation_id_fkey"
  FOREIGN KEY ("comms_conversation_id") REFERENCES "comms_conversations"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "tasks_comms_conversation_id_idx"
  ON "tasks" ("comms_conversation_id", "created_at")
  WHERE "comms_conversation_id" IS NOT NULL;

DROP TABLE "comms_conversation_tickets";

-- ---------------------------------------------------------------------------
-- 8. board_source_connection_credentials -> board_source_connections
-- ---------------------------------------------------------------------------
ALTER TABLE "board_source_connections"
  ADD COLUMN "access_token_ciphertext" TEXT,
  ADD COLUMN "refresh_token_ciphertext" TEXT,
  ADD COLUMN "token_expires_at" TIMESTAMP(3),
  ADD COLUMN "credential_key_version" TEXT,
  ADD COLUMN "credential_updated_at" TIMESTAMP(3);

UPDATE "board_source_connections" c
SET "access_token_ciphertext" = cred."access_token_ciphertext",
    "refresh_token_ciphertext" = cred."refresh_token_ciphertext",
    "token_expires_at" = cred."expires_at",
    "credential_key_version" = cred."key_version",
    "credential_updated_at" = cred."updated_at"
FROM "board_source_connection_credentials" cred
WHERE cred."connection_id" = c."id";

DROP TABLE "board_source_connection_credentials";

-- ---------------------------------------------------------------------------
-- 9. comms_meta_page_credentials -> comms_meta_page_connections
-- ---------------------------------------------------------------------------
ALTER TABLE "comms_meta_page_connections"
  ADD COLUMN "page_token_ciphertext" TEXT,
  ADD COLUMN "credential_key_version" TEXT,
  ADD COLUMN "credential_updated_at" TIMESTAMP(3);

UPDATE "comms_meta_page_connections" c
SET "page_token_ciphertext" = cred."page_token_ciphertext",
    "credential_key_version" = cred."key_version",
    "credential_updated_at" = cred."updated_at"
FROM "comms_meta_page_credentials" cred
WHERE cred."connection_id" = c."id";

DROP TABLE "comms_meta_page_credentials";

-- ---------------------------------------------------------------------------
-- 10. kelpie_presentations -> tool_calls
-- ---------------------------------------------------------------------------
ALTER TABLE "tool_calls"
  ADD COLUMN "kelpie_client_id" UUID,
  ADD COLUMN "kelpie_status" TEXT,
  ADD COLUMN "kelpie_expires_at" TIMESTAMP(3),
  ADD COLUMN "kelpie_presentation" JSONB;

UPDATE "tool_calls" tc
SET "kelpie_client_id" = kp."client_id",
    "kelpie_status" = kp."status",
    "kelpie_expires_at" = kp."expires_at",
    "kelpie_presentation" = jsonb_build_object(
      'runId', kp."run_id",
      'threadId', kp."thread_id",
      'teamId', kp."team_id",
      'organizationId', kp."organization_id",
      'requesterUserId', kp."requester_user_id",
      'ownerIssuer', kp."owner_issuer",
      'ownerSubject', kp."owner_subject",
      'deviceId', kp."device_id"
    )
FROM "kelpie_presentations" kp
WHERE kp."tool_call_id" = tc."id";

CREATE INDEX "tool_calls_kelpie_client_expiry_idx"
  ON "tool_calls" ("kelpie_client_id", "kelpie_expires_at")
  WHERE "kelpie_client_id" IS NOT NULL;

DROP TABLE "kelpie_presentations";

-- ---------------------------------------------------------------------------
-- 11. knowledge_document_evidence -> knowledge_page_versions.evidence
-- ---------------------------------------------------------------------------
ALTER TABLE "knowledge_page_versions"
  ADD COLUMN "evidence" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "knowledge_page_versions" v
SET "evidence" = sub."ev"
FROM (
  SELECT
    "version_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id",
        'sourceType', "source_type"::text,
        'sourceId', "source_id",
        'sourceVersionId', "source_version_id",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "created_at", "id"
    ) AS "ev"
  FROM "knowledge_document_evidence"
  GROUP BY "version_id"
) sub
WHERE sub."version_id" = v."id";

DROP TABLE "knowledge_document_evidence";
DROP TYPE IF EXISTS "KnowledgeDocumentEvidenceSourceType";

-- ---------------------------------------------------------------------------
-- 12. finance_cash_statement_events -> finance_cash_statements.events
-- ---------------------------------------------------------------------------
ALTER TABLE "finance_cash_statements"
  ADD COLUMN "events" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "finance_cash_statements" s
SET "events" = sub."ev"
FROM (
  SELECT
    "statement_id",
    jsonb_agg(
      jsonb_build_object(
        'sequence', "sequence",
        'action', "action",
        'reason', "reason",
        'endOn', to_char("end_on", 'YYYY-MM-DD'),
        'closingAmount', "closing_amount"::text,
        'previousEndOn', CASE WHEN "previous_end_on" IS NULL THEN NULL ELSE to_char("previous_end_on", 'YYYY-MM-DD') END,
        'previousClosingAmount', "previous_closing_amount"::text,
        'recordedBalance', "recorded_balance"::text,
        'recordedAt', to_char("recorded_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'actorId', "actor_id"
      )
      ORDER BY "sequence"
    ) AS "ev"
  FROM "finance_cash_statement_events"
  GROUP BY "statement_id"
) sub
WHERE sub."statement_id" = s."id";

DROP TABLE "finance_cash_statement_events";

-- ---------------------------------------------------------------------------
-- 13. mcp_app_curation_revisions -> mcp_catalog_entries.curation_revisions
-- ---------------------------------------------------------------------------
ALTER TABLE "mcp_catalog_entries"
  ADD COLUMN "curation_revisions" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "mcp_catalog_entries" e
SET "curation_revisions" = sub."revs"
FROM (
  SELECT
    "app_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id",
        'revision', "revision",
        'snapshot', "snapshot",
        'digest', "digest",
        'classification', "classification",
        'reviewId', "review_id",
        'state', "state",
        'createdBy', "created_by",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'appliedAt', CASE WHEN "applied_at" IS NULL THEN NULL ELSE to_char("applied_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
      )
      ORDER BY "revision"
    ) AS "revs"
  FROM "mcp_app_curation_revisions"
  GROUP BY "app_id"
) sub
WHERE sub."app_id" = e."id";

DROP TABLE "mcp_app_curation_revisions";

-- ---------------------------------------------------------------------------
-- 14. outcome_job_artifacts -> outcome_jobs.artifacts
-- ---------------------------------------------------------------------------
ALTER TABLE "outcome_jobs"
  ADD COLUMN "artifacts" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "outcome_jobs" j
SET "artifacts" = sub."arts"
FROM (
  SELECT
    "outcome_job_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id",
        'organizationId', "organization_id",
        'kind', "kind",
        'resourceId', "resource_id",
        'summary', "summary",
        'producedByAgentId', "produced_by_agent_id",
        'producedByRunId', "produced_by_run_id",
        'disclosureBasis', "disclosure_basis",
        'verifiedAt', CASE WHEN "verified_at" IS NULL THEN NULL ELSE to_char("verified_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "created_at", "id"
    ) AS "arts"
  FROM "outcome_job_artifacts"
  GROUP BY "outcome_job_id"
) sub
WHERE sub."outcome_job_id" = j."id";

DROP TABLE "outcome_job_artifacts";

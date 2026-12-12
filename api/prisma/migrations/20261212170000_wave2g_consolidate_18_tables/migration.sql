-- Wave 2G: Consolidate 18 zero-trigger leaf, satellite, and receipt tables (-18 net tables, -2 unused enums)
-- Tables consolidated:
--   SystemCursor (1):
--     1. billing_organization_attention_reconciliations
--   EphemeralAuthToken (2):
--     2. executor_t3_issuer_offers
--     3. agent_refresh_token_retirements
--   OperationReceipt (2):
--     4. t3_paired_launch_occurrences
--     5. supervision_check_failures
--   Inlined 1:1 / bounded children onto parent (12):
--     6. local_inference_resource_enrollments -> local_inference_hosts.(enrolled_resource_id, enrolled_at)
--     7. comms_message_screenings -> comms_messages.(screening_endpoint_id, screening_state, screening_verdict, screening_probability, screening_completed_at, screening)
--     8. executor_project_access -> executors.allowed_project_ids (GIN)
--     9. agent_trigger_mcp_dependencies -> agent_triggers.(mcp_dependencies, mcp_dependency_instance_ids GIN)
--    10. outcome_job_configured_agents -> outcome_jobs.configured_agents
--    11. tool_image_attachment_runs -> tool_image_attachments.(runs, run_ids GIN)
--    12. page_labels -> knowledge_pages.(labels, normalized_labels GIN)
--    13. agent_access_credential_mailboxes -> agent_access_credentials.mailboxes
--    14. agent_access_credential_teams -> agent_access_credentials.teams
--    15. executor_standing_policy_executors -> executor_standing_policies.(executors, executor_ids GIN)
--    16. payroll_approver_limits -> payroll_books.approver_limits
--    17. newsletter_settings -> teams.(newsletter_settings, newsletter_default_agent_id)
--   Merged peer table (1):
--    18. call_invites -> call_participants.(invite_state, responded_at, nullable joined_at)

-- ---------------------------------------------------------------------------
-- 1. billing_organization_attention_reconciliations -> system_cursors
-- ---------------------------------------------------------------------------
INSERT INTO "system_cursors" ("namespace", "scope_key", "group_key", "value_bigint", "updated_at")
SELECT
  'billing_org_attention_reconciliation',
  "organization_id"::text || ':' || "user_id"::text,
  "organization_id"::text,
  "generation",
  "updated_at"
FROM "billing_organization_attention_reconciliations"
ON CONFLICT ("namespace", "scope_key") DO UPDATE
  SET "value_bigint" = EXCLUDED."value_bigint",
      "updated_at" = EXCLUDED."updated_at";

DROP TABLE "billing_organization_attention_reconciliations";

-- ---------------------------------------------------------------------------
-- 2. executor_t3_issuer_offers -> ephemeral_auth_tokens
-- ---------------------------------------------------------------------------
INSERT INTO "ephemeral_auth_tokens" (
  "kind", "lookup_key", "subject_id", "key_version", "payload", "expires_at", "created_at"
)
SELECT
  'executor_t3_issuer_offer',
  "digest",
  "executor_id"::text,
  "id"::text,
  jsonb_build_object('id', "id", 'keyId', "key_id", 'offer', "offer"),
  "expires_at",
  "created_at"
FROM "executor_t3_issuer_offers"
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

DROP TABLE "executor_t3_issuer_offers";

-- ---------------------------------------------------------------------------
-- 3. agent_refresh_token_retirements -> ephemeral_auth_tokens
-- ---------------------------------------------------------------------------
INSERT INTO "ephemeral_auth_tokens" (
  "kind", "lookup_key", "subject_id", "payload", "expires_at", "consumed_at", "created_at"
)
SELECT
  'agent_refresh_token_retirement',
  "hash",
  "credential_id"::text,
  jsonb_build_object(
    'successorCiphertext', "successor_ciphertext",
    'successorIv', "successor_iv",
    'successorAuthTag', "successor_auth_tag"
  ),
  '9999-12-31T00:00:00Z'::timestamptz,
  "retired_at",
  "retired_at"
FROM "agent_refresh_token_retirements"
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

DROP TABLE "agent_refresh_token_retirements";

-- ---------------------------------------------------------------------------
-- 4. t3_paired_launch_occurrences -> operation_receipts
-- ---------------------------------------------------------------------------
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "input_hash", "status", "payload", "created_at", "updated_at"
)
SELECT
  't3_paired_launch_occurrence',
  "executor_id"::text || ':' || "environment_id",
  "command_id",
  "delivery_id",
  "request_digest",
  "grant_id"::text,
  jsonb_build_object(
    'grantId', "grant_id",
    'executorId', "executor_id",
    'environmentId', "environment_id",
    'triggerId', "trigger_id"
  ),
  now(),
  now()
FROM "t3_paired_launch_occurrences"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "t3_paired_launch_occurrences";

-- ---------------------------------------------------------------------------
-- 5. supervision_check_failures -> operation_receipts
-- ---------------------------------------------------------------------------
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id", "status", "payload", "expires_at", "created_at", "updated_at"
)
SELECT
  'supervision_check_failure',
  "thread_id"::text,
  "run_id"::text,
  "id",
  "organization_id",
  "reason",
  jsonb_build_object('teamId', "team_id"),
  "resolved_at",
  "created_at",
  "created_at"
FROM "supervision_check_failures"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "supervision_check_failures";

-- ---------------------------------------------------------------------------
-- 6. local_inference_resource_enrollments -> local_inference_hosts
-- ---------------------------------------------------------------------------
ALTER TABLE "local_inference_hosts"
  ADD COLUMN "enrolled_resource_id" UUID,
  ADD COLUMN "enrolled_at" TIMESTAMP(3);

UPDATE "local_inference_hosts" h
SET "enrolled_resource_id" = e."resource_id",
    "enrolled_at" = e."created_at"
FROM "local_inference_resource_enrollments" e
WHERE e."host_id" = h."id";

ALTER TABLE "local_inference_hosts"
  ADD CONSTRAINT "local_inference_hosts_enrolled_resource_fkey"
  FOREIGN KEY ("enrolled_resource_id", "custodian_user_id")
  REFERENCES "local_inference_resources"("id", "custodian_user_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "local_inference_hosts_enrolled_resource_org_idx"
  ON "local_inference_hosts" ("enrolled_resource_id", "organization_id")
  WHERE "enrolled_resource_id" IS NOT NULL;

DROP TABLE "local_inference_resource_enrollments";

-- ---------------------------------------------------------------------------
-- 7. comms_message_screenings -> comms_messages
-- ---------------------------------------------------------------------------
ALTER TABLE "comms_messages"
  ADD COLUMN "screening_endpoint_id" UUID,
  ADD COLUMN "screening_state" TEXT,
  ADD COLUMN "screening_verdict" TEXT,
  ADD COLUMN "screening_probability" DOUBLE PRECISION,
  ADD COLUMN "screening_completed_at" TIMESTAMP(3),
  ADD COLUMN "screening" JSONB;

ALTER TABLE "comms_messages"
  ADD CONSTRAINT "comms_messages_screening_state_check"
  CHECK ("screening_state" IS NULL OR "screening_state" IN ('pending', 'done', 'unavailable'));

UPDATE "comms_messages" m
SET "screening_endpoint_id" = s."endpoint_id",
    "screening_state" = s."state",
    "screening_verdict" = s."verdict"::text,
    "screening_probability" = s."probability",
    "screening_completed_at" = s."completed_at",
    "screening" = jsonb_build_object(
      'findings', to_jsonb(s."findings"),
      'rubricVersion', s."rubric_version",
      'attempts', s."attempts",
      'lastError', s."last_error",
      'createdAt', to_char(s."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
FROM "comms_message_screenings" s
WHERE s."message_id" = m."id";

CREATE INDEX "comms_messages_screening_endpoint_idx"
  ON "comms_messages" ("screening_endpoint_id", "screening_completed_at")
  WHERE "screening_state" IS NOT NULL;

DROP TABLE "comms_message_screenings";
DROP TYPE IF EXISTS "CommsScreeningVerdict";

-- ---------------------------------------------------------------------------
-- 8. executor_project_access -> executors.allowed_project_ids
-- ---------------------------------------------------------------------------
ALTER TABLE "executors"
  ADD COLUMN "allowed_project_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

UPDATE "executors" e
SET "allowed_project_ids" = sub."ids"
FROM (
  SELECT "executor_id", array_agg("project_id" ORDER BY "project_id") AS "ids"
  FROM "executor_project_access"
  GROUP BY "executor_id"
) sub
WHERE sub."executor_id" = e."id";

CREATE INDEX "executors_allowed_project_ids_gin_idx"
  ON "executors" USING GIN ("allowed_project_ids");

DROP TABLE "executor_project_access";

-- ---------------------------------------------------------------------------
-- 9. agent_trigger_mcp_dependencies -> agent_triggers
-- ---------------------------------------------------------------------------
ALTER TABLE "agent_triggers"
  ADD COLUMN "mcp_dependencies" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "mcp_dependency_instance_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

UPDATE "agent_triggers" t
SET "mcp_dependencies" = sub."deps",
    "mcp_dependency_instance_ids" = sub."instance_ids"
FROM (
  SELECT
    "trigger_id",
    jsonb_agg(
      jsonb_build_object(
        'instanceId', "instance_id",
        'credentialRef', "credential_ref",
        'pausedHealthRevision', "paused_health_revision"
      )
      ORDER BY "instance_id"
    ) AS "deps",
    array_agg("instance_id" ORDER BY "instance_id") AS "instance_ids"
  FROM "agent_trigger_mcp_dependencies"
  GROUP BY "trigger_id"
) sub
WHERE sub."trigger_id" = t."id";

CREATE INDEX "agent_triggers_mcp_dep_instance_ids_gin_idx"
  ON "agent_triggers" USING GIN ("mcp_dependency_instance_ids");

DROP TABLE "agent_trigger_mcp_dependencies";

-- ---------------------------------------------------------------------------
-- 10. outcome_job_configured_agents -> outcome_jobs.configured_agents
-- ---------------------------------------------------------------------------
ALTER TABLE "outcome_jobs"
  ADD COLUMN "configured_agents" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "outcome_jobs" j
SET "configured_agents" = sub."agents"
FROM (
  SELECT
    "outcome_job_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id",
        'proposedKey', "proposed_key",
        'plannedAgentId', "planned_agent_id",
        'agentId', "agent_id",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "created_at", "id"
    ) AS "agents"
  FROM "outcome_job_configured_agents"
  GROUP BY "outcome_job_id"
) sub
WHERE sub."outcome_job_id" = j."id";

DROP TABLE "outcome_job_configured_agents";

-- ---------------------------------------------------------------------------
-- 11. tool_image_attachment_runs -> tool_image_attachments
-- ---------------------------------------------------------------------------
ALTER TABLE "tool_image_attachments"
  ADD COLUMN "runs" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "run_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

UPDATE "tool_image_attachments" a
SET "runs" = sub."runs_json",
    "run_ids" = sub."run_ids"
FROM (
  SELECT
    "attachment_id",
    jsonb_agg(
      jsonb_build_object(
        'runId', "run_id",
        'toolCallId', "tool_call_id",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "created_at", "run_id"
    ) AS "runs_json",
    array_agg("run_id" ORDER BY "run_id") AS "run_ids"
  FROM "tool_image_attachment_runs"
  GROUP BY "attachment_id"
) sub
WHERE sub."attachment_id" = a."attachment_id";

CREATE INDEX "tool_image_attachments_run_ids_gin_idx"
  ON "tool_image_attachments" USING GIN ("run_ids");

DROP TABLE "tool_image_attachment_runs";

-- ---------------------------------------------------------------------------
-- 12. page_labels -> knowledge_pages.(labels, normalized_labels)
-- ---------------------------------------------------------------------------
ALTER TABLE "knowledge_pages"
  ADD COLUMN "labels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "normalized_labels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "knowledge_pages" p
SET "labels" = sub."display_labels",
    "normalized_labels" = sub."norm_labels"
FROM (
  SELECT
    "page_id",
    array_agg("name" ORDER BY "normalized_name") AS "display_labels",
    array_agg("normalized_name" ORDER BY "normalized_name") AS "norm_labels"
  FROM "page_labels"
  GROUP BY "page_id"
) sub
WHERE sub."page_id" = p."id";

CREATE INDEX "knowledge_pages_normalized_labels_gin_idx"
  ON "knowledge_pages" USING GIN ("normalized_labels");

DROP TABLE "page_labels";

-- ---------------------------------------------------------------------------
-- 13 & 14. agent_access_credential_mailboxes & agent_access_credential_teams
--          -> agent_access_credentials.(mailboxes, teams)
-- ---------------------------------------------------------------------------
ALTER TABLE "agent_access_credentials"
  ADD COLUMN "teams" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "mailboxes" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "agent_access_credentials" c
SET "teams" = sub."teams_json"
FROM (
  SELECT
    "credential_id",
    jsonb_agg(
      jsonb_build_object(
        'teamId', "team_id",
        'projectId', "project_id",
        'uoaIdentity', "uoa_identity",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "created_at", "team_id"
    ) AS "teams_json"
  FROM "agent_access_credential_teams"
  GROUP BY "credential_id"
) sub
WHERE sub."credential_id" = c."id";

UPDATE "agent_access_credentials" c
SET "mailboxes" = sub."mailboxes_json"
FROM (
  SELECT
    "credential_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id",
        'teamId', "team_id",
        'source', "source"::text,
        'mailboxConnectionId', "mailbox_connection_id",
        'commsConnectionId', "comms_connection_id",
        'ownerUserId', "owner_user_id",
        'sourceRevision', "source_revision",
        'providerAccountId', "provider_account_id",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "created_at", "id"
    ) AS "mailboxes_json"
  FROM "agent_access_credential_mailboxes"
  GROUP BY "credential_id"
) sub
WHERE sub."credential_id" = c."id";

DROP TABLE "agent_access_credential_mailboxes";
DROP TABLE "agent_access_credential_teams";
DROP TYPE IF EXISTS "AgentMailboxSource";

-- ---------------------------------------------------------------------------
-- 15. executor_standing_policy_executors -> executor_standing_policies
-- ---------------------------------------------------------------------------
ALTER TABLE "executor_standing_policies"
  ADD COLUMN "executors" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "executor_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

UPDATE "executor_standing_policies" p
SET "executors" = sub."execs_json",
    "executor_ids" = sub."exec_ids"
FROM (
  SELECT
    "policy_id",
    jsonb_agg(
      jsonb_build_object(
        'executorId', "executor_id",
        'position', "position",
        'descriptorConfigDigest', "descriptor_config_digest",
        'localPolicyDigest', "local_policy_digest",
        'createdAt', to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY "position"
    ) AS "execs_json",
    array_agg("executor_id" ORDER BY "position") AS "exec_ids"
  FROM "executor_standing_policy_executors"
  GROUP BY "policy_id"
) sub
WHERE sub."policy_id" = p."id";

CREATE INDEX "executor_standing_policies_executor_ids_gin_idx"
  ON "executor_standing_policies" USING GIN ("executor_ids");

DROP TABLE "executor_standing_policy_executors";

-- ---------------------------------------------------------------------------
-- 16. payroll_approver_limits -> payroll_books.approver_limits
-- ---------------------------------------------------------------------------
ALTER TABLE "payroll_books"
  ADD COLUMN "approver_limits" JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE "payroll_books" b
SET "approver_limits" = sub."limits_json"
FROM (
  SELECT
    "book_id",
    jsonb_object_agg("actor_id"::text, to_jsonb("department_ids")) AS "limits_json"
  FROM "payroll_approver_limits"
  GROUP BY "book_id"
) sub
WHERE sub."book_id" = b."id";

DROP TABLE "payroll_approver_limits";

-- ---------------------------------------------------------------------------
-- 17. newsletter_settings -> teams.(newsletter_settings, newsletter_default_agent_id)
-- ---------------------------------------------------------------------------
ALTER TABLE "teams"
  ADD COLUMN "newsletter_default_agent_id" UUID,
  ADD COLUMN "newsletter_settings" JSONB;

ALTER TABLE "teams"
  ADD CONSTRAINT "teams_newsletter_default_agent_id_fkey"
  FOREIGN KEY ("newsletter_default_agent_id")
  REFERENCES "agents"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "teams" t
SET "newsletter_default_agent_id" = s."default_agent_id",
    "newsletter_settings" = jsonb_build_object(
      'picturesSpaceId', s."pictures_space_id",
      'picturesFolderPageId', s."pictures_folder_page_id",
      'postalAddress', s."postal_address",
      'challengeProvider', s."challenge_provider",
      'challengeSiteKey', s."challenge_site_key",
      'challengeSecretRef', s."challenge_secret_ref",
      'brand', s."brand",
      'createdAt', to_char(s."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt', to_char(s."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
FROM "newsletter_settings" s
WHERE s."team_id" = t."id";

DROP TABLE "newsletter_settings";

-- ---------------------------------------------------------------------------
-- 18. call_invites -> call_participants
-- ---------------------------------------------------------------------------
ALTER TABLE "call_participants"
  ALTER COLUMN "joined_at" DROP NOT NULL,
  ALTER COLUMN "joined_at" DROP DEFAULT,
  ADD COLUMN "invite_state" TEXT,
  ADD COLUMN "responded_at" TIMESTAMP(3);

INSERT INTO "call_participants" ("id", "call_id", "user_id", "joined_at", "left_at", "invite_state", "responded_at")
SELECT "id", "call_id", "user_id", NULL, NULL, "state", "responded_at"
FROM "call_invites"
ON CONFLICT ("call_id", "user_id") DO UPDATE
  SET "invite_state" = EXCLUDED."invite_state",
      "responded_at" = EXCLUDED."responded_at";

CREATE INDEX "call_participants_user_id_invite_state_idx"
  ON "call_participants" ("user_id", "invite_state")
  WHERE "invite_state" IS NOT NULL;

DROP TABLE "call_invites";

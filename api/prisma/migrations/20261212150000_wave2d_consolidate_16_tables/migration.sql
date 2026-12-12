-- Wave 2D (-16 net tables: 590 -> 574; -2 unused enums):
--   1. Inline 9 zero-trigger satellite/leaf tables onto their parent models:
--      user_status_rules, user_status_schedules -> user_statuses.{rules,schedules}
--      dev_ticket_placements -> tasks.{dev_placement_platform,dev_placement_machine_id,dev_placement_set_by_user_id}
--      website_chat_welcome_translations -> comms_website_chat_widgets.welcome_translations
--      phone_call_transcripts -> phone_calls.transcript_items
--      executor_t3_inspection_runtimes -> executor_t3_environments.{inspection_runtime,inspection_runtime_expires_at}
--      model_subscription_model_restrictions -> model_subscriptions.model_restrictions
--      task_set_steps -> task_set_attempts.steps
--      gmail_mailbox_transfers -> comms_connections.{pending_transfer,pending_transfer_expires_at}
--   2. Move 5 tables into operation_receipts:
--      dev_session_pauses, dev_session_slots, agent_conversation_suggestions,
--      mcp_credential_failures, uoa_revocation_receipts.
--   3. Move 2 counter/quota tables into system_cursors:
--      executor_standing_policy_daily_spend, site_agent_session_quotas.

-- 1 & 2. UserStatusRule + UserStatusSchedule -> user_statuses.{rules, schedules}
ALTER TABLE "user_statuses"
    ADD COLUMN "schedules" JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN "rules" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "user_statuses" s
SET "schedules" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', sc."id"::text,
            'statusId', sc."status_id"::text,
            'kind', sc."kind"::text,
            'label', sc."label",
            'enabled', sc."enabled",
            'startsAt', CASE WHEN sc."starts_at" IS NOT NULL THEN to_char(sc."starts_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
            'endsAt', CASE WHEN sc."ends_at" IS NOT NULL THEN to_char(sc."ends_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
            'dayOfWeek', sc."day_of_week",
            'startTime', sc."start_time",
            'endTime', sc."end_time",
            'timezone', sc."timezone",
            'createdAt', to_char(sc."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updatedAt', to_char(sc."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY sc."created_at" ASC
    )
    FROM "user_status_schedules" sc
    WHERE sc."status_id" = s."id"
), '[]'::jsonb),
"rules" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', r."id"::text,
            'statusId', r."status_id"::text,
            'scope', r."scope"::text,
            'channelId', r."channel_id"::text,
            'projectId', r."project_id"::text,
            'agentId', r."agent_id"::text,
            'agentEnabled', r."agent_enabled",
            'instructions', r."instructions",
            'priority', r."priority",
            'createdAt', to_char(r."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updatedAt', to_char(r."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY r."priority" ASC, r."created_at" ASC
    )
    FROM "user_status_rules" r
    WHERE r."status_id" = s."id"
), '[]'::jsonb);

DROP TABLE "user_status_rules";
DROP TABLE "user_status_schedules";
DROP TYPE "UserStatusRuleScope";
DROP TYPE "UserStatusScheduleKind";

-- 3. DevSessionPause -> operation_receipts
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "expires_at", "payload")
SELECT
    'dev_session_pause',
    "executor_id"::text,
    "session_id"::text,
    "until",
    jsonb_build_object('agentId', "agent_id"::text)
FROM "dev_session_pauses"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "dev_session_pauses";

-- 4. DevSessionSlot -> operation_receipts
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "input_hash")
SELECT
    'dev_session_slot',
    "executor_id"::text,
    "command_id"::text,
    "session_id"
FROM "dev_session_slots"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "dev_session_slots";

-- 5. DevTicketPlacement -> tasks.{dev_placement_platform, dev_placement_machine_id, dev_placement_set_by_user_id}
ALTER TABLE "tasks"
    ADD COLUMN "dev_placement_platform" TEXT,
    ADD COLUMN "dev_placement_machine_id" UUID,
    ADD COLUMN "dev_placement_set_by_user_id" UUID;

UPDATE "tasks" t
SET
    "dev_placement_platform" = p."platform",
    "dev_placement_machine_id" = p."pinned_machine_id",
    "dev_placement_set_by_user_id" = p."set_by_user_id"
FROM "dev_ticket_placements" p
WHERE p."task_id" = t."id";

ALTER TABLE "tasks"
    ADD CONSTRAINT "tasks_dev_placement_machine_id_fkey"
    FOREIGN KEY ("dev_placement_machine_id") REFERENCES "executors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "tasks_dev_placement_machine_id_idx"
    ON "tasks" ("dev_placement_machine_id")
    WHERE "dev_placement_machine_id" IS NOT NULL;

DROP TABLE "dev_ticket_placements";

-- 6. WebsiteChatWelcomeTranslation -> comms_website_chat_widgets.welcome_translations
ALTER TABLE "comms_website_chat_widgets"
    ADD COLUMN "welcome_translations" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "comms_website_chat_widgets" w
SET "welcome_translations" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'welcomeRevision', t."welcome_revision",
            'sourceHash', t."source_hash",
            'targetLanguage', t."target_language",
            'provider', t."provider",
            'model', t."model",
            'policyRevision', t."policy_revision",
            'translatedText', t."translated_text"
        ) ORDER BY t."created_at" ASC
    )
    FROM "website_chat_welcome_translations" t
    WHERE t."endpoint_id" = w."endpoint_id"
), '[]'::jsonb);

DROP TABLE "website_chat_welcome_translations";

-- 7. PhoneCallTranscript -> phone_calls.transcript_items
ALTER TABLE "phone_calls"
    ADD COLUMN "transcript_items" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "phone_calls" c
SET "transcript_items" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', t."id"::text,
            'itemId', t."item_id",
            'contentIndex', t."content_index",
            'text', t."text",
            'receivedAt', to_char(t."received_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY t."received_at" ASC, t."id" ASC
    )
    FROM "phone_call_transcripts" t
    WHERE t."call_id" = c."id"
), '[]'::jsonb);

DROP TABLE "phone_call_transcripts";

-- 8. AgentConversationSuggestions -> operation_receipts
INSERT INTO "operation_receipts" (
    "scope_kind", "scope_id", "operation_key", "organization_id", "input_hash", "expires_at", "payload"
)
SELECT
    'agent_conversation_suggestions',
    "organization_id"::text || ':' || "user_id"::text,
    "agent_id"::text,
    "organization_id",
    "activity_hash",
    "attempted_at",
    jsonb_build_object(
        'generatedAt', CASE WHEN "generated_at" IS NOT NULL THEN to_char("generated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'questions', to_jsonb("questions"),
        'sources', "sources"
    )
FROM "agent_conversation_suggestions"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "agent_conversation_suggestions";

-- 9. ExecutorT3InspectionRuntime -> executor_t3_environments.{inspection_runtime, inspection_runtime_expires_at}
ALTER TABLE "executor_t3_environments"
    ADD COLUMN "inspection_runtime" JSONB,
    ADD COLUMN "inspection_runtime_expires_at" TIMESTAMP(3);

UPDATE "executor_t3_environments" e
SET
    "inspection_runtime" = jsonb_build_object(
        'connectionEpoch', r."connection_epoch"::text,
        'runtimeGeneration', r."runtime_generation",
        'sourceRevision', r."source_revision",
        'physicalRootKey', r."physical_root_key",
        'captureGeneration', r."capture_generation"
    ),
    "inspection_runtime_expires_at" = r."expires_at"
FROM "executor_t3_inspection_runtimes" r
WHERE r."executor_id" = e."executor_id" AND r."environment_id" = e."environment_id";

CREATE INDEX "executor_t3_environments_inspection_runtime_expiry_idx"
    ON "executor_t3_environments" ("inspection_runtime_expires_at")
    WHERE "inspection_runtime_expires_at" IS NOT NULL;

DROP TABLE "executor_t3_inspection_runtimes";

-- 10. ExecutorStandingPolicyDailySpend -> system_cursors
INSERT INTO "system_cursors" ("namespace", "scope_key", "group_key", "cursor_text", "updated_at")
SELECT
    'executor_policy_daily_spend',
    "policy_id"::text || ':' || to_char("day", 'YYYY-MM-DD'),
    "policy_id"::text,
    "cost_usd"::text,
    "updated_at"
FROM "executor_standing_policy_daily_spend"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;
DROP TABLE "executor_standing_policy_daily_spend";

-- 11. SiteAgentSessionQuota -> system_cursors
INSERT INTO "system_cursors" ("namespace", "scope_key", "group_key", "value_bigint", "timestamp_value")
SELECT
    'site_agent_session_quota',
    "installation_id"::text || ':' || "session_id",
    "installation_id"::text,
    "turns"::bigint,
    "expires_at"
FROM "site_agent_session_quotas"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;
DROP TABLE "site_agent_session_quotas";

-- 12. McpCredentialFailure -> operation_receipts
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "created_at", "updated_at")
SELECT
    'mcp_credential_failure',
    "instance_id"::text,
    "credential_ref",
    "failed_at",
    "failed_at"
FROM "mcp_credential_failures"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "mcp_credential_failures";

-- 13. ModelSubscriptionModelRestriction -> model_subscriptions.model_restrictions
ALTER TABLE "model_subscriptions"
    ADD COLUMN "model_restrictions" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "model_subscriptions" s
SET "model_restrictions" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'epoch', r."epoch",
            'model', r."model",
            'reason', r."reason",
            'contextWindowTokens', r."context_window_tokens",
            'createdAt', to_char(r."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY r."epoch" ASC, r."model" ASC
    )
    FROM "model_subscription_model_restrictions" r
    WHERE r."subscription_id" = s."id"
), '[]'::jsonb);

DROP TABLE "model_subscription_model_restrictions";

-- 14. TaskSetStep -> task_set_attempts.steps
ALTER TABLE "task_set_attempts"
    ADD COLUMN "steps" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "task_set_attempts" a
SET "steps" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', st."id"::text,
            'sequence', st."sequence",
            'inputHash', st."input_hash",
            'result', st."result",
            'createdAt', to_char(st."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'completedAt', CASE WHEN st."completed_at" IS NOT NULL THEN to_char(st."completed_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END
        ) ORDER BY st."sequence" ASC
    )
    FROM "task_set_steps" st
    WHERE st."attempt_id" = a."id"
), '[]'::jsonb);

DROP TABLE "task_set_steps";

-- 15. GmailMailboxTransfer -> comms_connections.{pending_transfer, pending_transfer_expires_at}
ALTER TABLE "comms_connections"
    ADD COLUMN "pending_transfer" JSONB,
    ADD COLUMN "pending_transfer_expires_at" TIMESTAMP(3);

UPDATE "comms_connections" c
SET
    "pending_transfer" = jsonb_build_object(
        'id', t."id"::text,
        'recipientUserId', t."recipient_user_id"::text,
        'authorizationRevision', t."authorization_revision",
        'consentOrigin', t."consent_origin"
    ),
    "pending_transfer_expires_at" = t."expires_at"
FROM "gmail_mailbox_transfers" t
WHERE t."source_id" = c."id";

CREATE INDEX "comms_connections_pending_transfer_expiry_idx"
    ON "comms_connections" ("pending_transfer_expires_at")
    WHERE "pending_transfer_expires_at" IS NOT NULL;

DROP TABLE "gmail_mailbox_transfers";

-- 16. UoaRevocationReceipt -> operation_receipts
INSERT INTO "operation_receipts" (
    "scope_kind", "scope_id", "operation_key", "input_hash", "status", "expires_at", "payload", "created_at", "updated_at"
)
SELECT
    'uoa_revocation_receipt',
    "client_domain",
    "event_id",
    "event_hash",
    "cursor"::text,
    "applied_at",
    "event",
    "created_at",
    "created_at"
FROM "uoa_revocation_receipts"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

CREATE INDEX "operation_receipts_uoa_revocation_pending_idx"
    ON "operation_receipts" ("scope_id", "created_at")
    WHERE "scope_kind" = 'uoa_revocation_receipt' AND "expires_at" IS NULL;

DROP TABLE "uoa_revocation_receipts";

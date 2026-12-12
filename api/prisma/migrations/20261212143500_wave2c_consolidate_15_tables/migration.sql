-- Wave 2C (-15 net tables: 605 -> 590):
--   1. Inline 8 zero-trigger leaf child tables onto their parent models:
--      finance_cash_schedule_skips, task_set_item_revisions, platform_skill_category_aliases,
--      document_research_notes, site_agent_host_rounds, local_inference_model_contexts,
--      voice_transcript_batches, comms_message_translations.
--   2. Move 3 receipt/mapping tables into operation_receipts:
--      agent_specialist_graph_revisions, agent_trigger_subject_threads,
--      comms_conversation_translation_preferences.
--   3. Move 3 ephemeral auth/handoff tables into ephemeral_auth_tokens:
--      comms_import_source_sessions, secret_reveal_verifications, site_agent_host_handoffs.
--   4. Unify email_trusted_senders + email_blocked_senders -> email_sender_rules (-1).

-- 1. FinanceCashScheduleSkip -> finance_cash_schedules.skips
ALTER TABLE "finance_cash_schedules" ADD COLUMN "skips" JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE "finance_cash_schedules" s
SET "skips" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'date', to_char(k."date", 'YYYY-MM-DD'),
            'description', k."description",
            'amount', k."amount"::text
        ) ORDER BY k."date" ASC
    )
    FROM "finance_cash_schedule_skips" k
    WHERE k."schedule_id" = s."id"
), '[]'::jsonb);
DROP TABLE "finance_cash_schedule_skips";

-- 2. TaskSetItemRevision -> task_set_items.revisions
ALTER TABLE "task_set_items" ADD COLUMN "revisions" JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE "task_set_items" i
SET "revisions" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', r."id"::text,
            'revision', r."revision",
            'snapshot', r."snapshot",
            'createdAt', to_char(r."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY r."revision" ASC
    )
    FROM "task_set_item_revisions" r
    WHERE r."item_id" = i."id"
), '[]'::jsonb);
DROP TABLE "task_set_item_revisions";

-- 3. PlatformSkillCategoryAlias -> platform_skill_categories.aliases
ALTER TABLE "platform_skill_categories" ADD COLUMN "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
UPDATE "platform_skill_categories" c
SET "aliases" = COALESCE((
    SELECT array_agg(a."name" ORDER BY a."name")
    FROM "platform_skill_category_aliases" a
    WHERE a."category_id" = c."id"
), ARRAY[]::TEXT[]);
CREATE INDEX "platform_skill_categories_aliases_gin_idx"
    ON "platform_skill_categories" USING GIN ("aliases");
DROP TABLE "platform_skill_category_aliases";

-- 4. AgentSpecialistGraphRevision -> operation_receipts
INSERT INTO "operation_receipts" ("id", "scope_kind", "scope_id", "operation_key", "organization_id", "payload", "created_at")
SELECT "id", 'agent_specialist_graph', "root_agent_id"::text, "content_hash", "organization_id", "snapshot", "created_at"
FROM "agent_specialist_graph_revisions"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "agent_specialist_graph_revisions";

-- 5. AgentTriggerSubjectThread -> operation_receipts
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "input_hash", "created_at", "updated_at")
SELECT 'agent_trigger_subject_thread', "trigger_id"::text, "subject_key", "thread_id"::text, "created_at", "created_at"
FROM "agent_trigger_subject_threads"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "agent_trigger_subject_threads";

-- 6. DocumentResearchNote -> document_research.notes
ALTER TABLE "document_research" ADD COLUMN "notes" JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE "document_research" d
SET "notes" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'level', n."level",
            'noteIndex', n."note_index",
            'firstSection', n."first_section",
            'lastSection', n."last_section",
            'content', n."content",
            'model', n."model",
            'provider', n."provider",
            'runId', n."run_id"::text
        ) ORDER BY n."level" ASC, n."note_index" ASC
    )
    FROM "document_research_notes" n
    WHERE n."research_id" = d."id"
), '[]'::jsonb);
DROP TABLE "document_research_notes";

-- 7. SiteAgentHostRound -> site_agent_host_turns.rounds
ALTER TABLE "site_agent_host_turns" ADD COLUMN "rounds" JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE "site_agent_host_turns" t
SET "rounds" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', r."id"::text,
            'roundIndex', r."round_index",
            'status', r."status",
            'inputDigest', r."input_digest",
            'reply', r."reply",
            'actionDigest', r."action_digest",
            'actionName', r."action_name",
            'actionClaimedAt', CASE WHEN r."action_claimed_at" IS NOT NULL THEN to_char(r."action_claimed_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
            'cards', r."cards",
            'createdAt', to_char(r."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY r."round_index" ASC
    )
    FROM "site_agent_host_rounds" r
    WHERE r."turn_id" = t."id"
), '[]'::jsonb);
DROP TABLE "site_agent_host_rounds";

-- 8. LocalInferenceModelContext -> local_inference_hosts.model_contexts
ALTER TABLE "local_inference_hosts" ADD COLUMN "model_contexts" JSONB NOT NULL DEFAULT '{}'::jsonb;
UPDATE "local_inference_hosts" h
SET "model_contexts" = COALESCE((
    SELECT jsonb_object_agg(
        c."model_name",
        jsonb_build_object(
            'contextTokens', c."context_tokens",
            'setByUserId', c."set_by_user_id"::text,
            'updatedAt', to_char(c."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        )
    )
    FROM "local_inference_model_contexts" c
    WHERE c."host_id" = h."id"
), '{}'::jsonb);
DROP TABLE "local_inference_model_contexts";

-- 9. VoiceTranscriptBatch -> voice_sessions.transcript_batches
ALTER TABLE "voice_sessions" ADD COLUMN "transcript_batches" JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE "voice_sessions" s
SET "transcript_batches" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'batchNumber', b."batch_number",
            'lines', b."lines"
        ) ORDER BY b."batch_number" ASC
    )
    FROM "voice_transcript_batches" b
    WHERE b."voice_session_id" = s."id"
), '[]'::jsonb);
DROP TABLE "voice_transcript_batches";

-- 10. CommsMessageTranslation -> comms_messages.translations
ALTER TABLE "comms_messages" ADD COLUMN "translations" JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE "comms_messages" m
SET "translations" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'targetLanguage', t."target_language",
            'sourceHash', t."source_hash",
            'sourceLanguage', t."source_language",
            'translatedBody', t."translated_body",
            'modelProvider', t."model_provider",
            'model', t."model",
            'policyRevision', t."policy_revision"
        ) ORDER BY t."created_at" ASC
    )
    FROM "comms_message_translations" t
    WHERE t."message_id" = m."id"
), '[]'::jsonb);
DROP TABLE "comms_message_translations";

-- 11. CommsConversationTranslationPreference -> operation_receipts
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "status", "input_hash", "created_at", "updated_at")
SELECT 'comms_conv_translation_pref', "conversation_id"::text, "user_id"::text, "mode", "target_language", "created_at", "updated_at"
FROM "comms_conversation_translation_preferences"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "comms_conversation_translation_preferences";

-- 12. EmailTrustedSender + EmailBlockedSender -> email_sender_rules (-1)
CREATE TABLE "email_sender_rules" (
    "mailbox_id" UUID NOT NULL,
    "address" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_sender_rules_pkey" PRIMARY KEY ("mailbox_id", "address"),
    CONSTRAINT "email_sender_rules_verdict_check" CHECK ("verdict" IN ('trusted', 'blocked'))
);

INSERT INTO "email_sender_rules" ("mailbox_id", "address", "verdict", "created_at")
SELECT "mailbox_id", "address", 'blocked', "created_at"
FROM "email_blocked_senders"
ON CONFLICT ("mailbox_id", "address") DO NOTHING;

INSERT INTO "email_sender_rules" ("mailbox_id", "address", "verdict", "created_at")
SELECT "mailbox_id", "address", 'trusted', "created_at"
FROM "email_trusted_senders"
ON CONFLICT ("mailbox_id", "address") DO NOTHING;

DROP TABLE "email_trusted_senders";
DROP TABLE "email_blocked_senders";

-- 13. CommsImportSourceSession -> ephemeral_auth_tokens
INSERT INTO "ephemeral_auth_tokens" (
    "kind", "lookup_key", "organization_id", "user_id", "subject_id", "payload", "expires_at", "created_at"
)
SELECT
    'comms_import_source_session',
    "id"::text,
    "organization_id",
    "user_id",
    "state_token",
    jsonb_build_object(
        'teamId', "team_id"::text,
        'provider', "provider",
        'stateToken', "state_token",
        'redirectUri', "redirect_uri",
        'status', "status",
        'failureCode', "failure_code",
        'credentialRef', "credential_ref",
        'account', "account"
    ),
    "expires_at",
    "created_at"
FROM "comms_import_source_sessions"
ON CONFLICT ("kind", "lookup_key") DO NOTHING;
DROP TABLE "comms_import_source_sessions";

-- 14. SecretRevealVerification -> ephemeral_auth_tokens
INSERT INTO "ephemeral_auth_tokens" (
    "kind", "lookup_key", "organization_id", "user_id", "subject_id", "payload", "expires_at", "created_at"
)
SELECT
    'secret_reveal_verification',
    "id"::text,
    "organization_id",
    "user_id",
    "organization_id"::text || ':' || "team_id"::text || ':' || "user_id"::text || ':' || "session_id",
    jsonb_build_object(
        'teamId', "team_id"::text,
        'sessionId', "session_id",
        'method', "method",
        'status', "status",
        'challengeNonce', "challenge_nonce",
        'uoaChallengeId', "uoa_challenge_id",
        'verifiedAt', CASE WHEN "verified_at" IS NOT NULL THEN to_char("verified_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END
    ),
    "expires_at",
    "created_at"
FROM "secret_reveal_verifications"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;
DROP TABLE "secret_reveal_verifications";

-- 15. SiteAgentHostHandoff -> ephemeral_auth_tokens
INSERT INTO "ephemeral_auth_tokens" (
    "kind", "lookup_key", "subject_id", "payload", "expires_at", "consumed_at"
)
SELECT
    'site_agent_host_handoff',
    "token_digest",
    "authorization_id"::text,
    jsonb_build_object(
        'id', "id"::text,
        'authorizationId', "authorization_id"::text,
        'authorizationRevision', "authorization_revision",
        'assertionDigest', "assertion_digest",
        'externalSubjectRef', "external_subject_ref",
        'hostSessionRef', "host_session_ref",
        'redeemBefore', to_char("redeem_before" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    "expires_at",
    "consumed_at"
FROM "site_agent_host_handoffs"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

INSERT INTO "ephemeral_auth_tokens" (
    "kind", "lookup_key", "subject_id", "expires_at"
)
SELECT
    'site_agent_host_assertion',
    "assertion_digest",
    "authorization_id"::text,
    "expires_at"
FROM "site_agent_host_handoffs"
WHERE "expires_at" > NOW()
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

DROP TABLE "site_agent_host_handoffs";

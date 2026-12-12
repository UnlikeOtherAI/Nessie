-- Wave 2E (-15 net tables: 574 -> 559; -1 unused enum):
--   1. Inline 9 zero-trigger satellite/leaf tables onto their parent models:
--      phone_call_events -> phone_calls.events
--      safeguarding_case_events -> safeguarding_cases.events (-1 enum SafeguardingCaseEventAction)
--      mcp_catalog_organization_locks -> mcp_catalog_entries.{locked_organization_ids (GIN), organization_lock_meta}
--      agent_authorization_teams -> agent_authorization_requests.teams
--      site_agent_host_authorizations -> site_agent_installations.{host_authorization_id, host_authorization}
--      email_signature_fields -> email_signature_templates.fields
--      comms_contact_language_policies -> comms_contacts.language_policy
--      agent_skill_policies -> agents.skill_policy
--      comms_translation_policies -> teams.comms_translation_policy
--   2. Move 5 tables into operation_receipts:
--      knowledge_archive_file_cleanups, agent_email_subscriptions, email_signature_choices,
--      email_signature_values, email_suppressions.
--   3. Move 1 table into ephemeral_auth_tokens:
--      executor_enrollments.

-- 1. PhoneCallEvent -> phone_calls.events
ALTER TABLE "phone_calls"
    ADD COLUMN "events" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "phone_calls" c
SET "events" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', e."id"::text,
            'sequenceNumber', e."sequence_number",
            'status', e."status",
            'errorCode', e."error_code",
            'durationSeconds', e."duration_seconds",
            'receivedAt', to_char(e."received_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY e."received_at" ASC, e."sequence_number" ASC
    )
    FROM "phone_call_events" e
    WHERE e."call_id" = c."id"
), '[]'::jsonb);

DROP TABLE "phone_call_events";

-- 2. SafeguardingCaseEvent -> safeguarding_cases.events
ALTER TABLE "safeguarding_cases"
    ADD COLUMN "events" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "safeguarding_cases" sc
SET "events" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', e."id"::text,
            'action', e."action"::text,
            'actorUserId', e."actor_user_id"::text,
            'note', e."note",
            'runId', e."run_id"::text,
            'createdAt', to_char(e."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY e."created_at" ASC
    )
    FROM "safeguarding_case_events" e
    WHERE e."case_id" = sc."id"
), '[]'::jsonb);

DROP TABLE "safeguarding_case_events";
DROP TYPE "SafeguardingCaseEventAction";

-- 3. KnowledgeArchiveFileCleanup -> operation_receipts
INSERT INTO "operation_receipts" (
    "scope_kind", "scope_id", "operation_key", "organization_id", "status", "expires_at", "payload"
)
SELECT
    'knowledge_archive_file_cleanup',
    "page_id"::text,
    "operation_id"::text,
    "organization_id",
    CASE WHEN "folder_sync" THEN 'folder_sync' ELSE 'direct' END,
    "due_at",
    "attribution"
FROM "knowledge_archive_file_cleanups"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "knowledge_archive_file_cleanups";

-- 4. AgentEmailSubscription -> operation_receipts
INSERT INTO "operation_receipts" (
    "id", "scope_kind", "scope_id", "operation_key", "organization_id", "status", "created_at", "updated_at"
)
SELECT
    "id",
    'agent_email_subscription',
    "agent_id"::text,
    "user_id"::text,
    "organization_id",
    "team_id"::text,
    "created_at",
    "created_at"
FROM "agent_email_subscriptions"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "agent_email_subscriptions";

-- 5. McpCatalogOrganizationLock -> mcp_catalog_entries.{locked_organization_ids, organization_lock_meta}
ALTER TABLE "mcp_catalog_entries"
    ADD COLUMN "locked_organization_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "organization_lock_meta" JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE "mcp_catalog_entries" e
SET
    "locked_organization_ids" = COALESCE((
        SELECT array_agg(l."organization_id"::text ORDER BY l."locked_at" ASC)
        FROM "mcp_catalog_organization_locks" l
        WHERE l."catalog_entry_id" = e."id"
    ), ARRAY[]::TEXT[]),
    "organization_lock_meta" = COALESCE((
        SELECT jsonb_object_agg(
            l."organization_id"::text,
            jsonb_build_object(
                'lockedAt', to_char(l."locked_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'lockedBy', l."locked_by"::text
            )
        )
        FROM "mcp_catalog_organization_locks" l
        WHERE l."catalog_entry_id" = e."id"
    ), '{}'::jsonb);

CREATE INDEX "mcp_catalog_entries_locked_org_ids_gin_idx"
    ON "mcp_catalog_entries" USING GIN ("locked_organization_ids");

DROP TABLE "mcp_catalog_organization_locks";

-- 6. ExecutorEnrollment -> ephemeral_auth_tokens
INSERT INTO "ephemeral_auth_tokens" (
    "kind", "lookup_key", "subject_id", "payload", "expires_at", "consumed_at", "created_at"
)
SELECT
    'executor_enrollment',
    "id"::text,
    "executor_id"::text,
    jsonb_build_object(
        'id', "id"::text,
        'executorId', "executor_id"::text,
        'challengeVerifier', "challenge_verifier",
        'pendingPublicKey', "pending_public_key",
        'pendingFingerprint', "pending_fingerprint",
        'descriptorDigest', "descriptor_digest"
    ),
    "expires_at",
    "consumed_at",
    "created_at"
FROM "executor_enrollments"
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

DROP TABLE "executor_enrollments";

-- 7. AgentAuthorizationTeam -> agent_authorization_requests.teams
ALTER TABLE "agent_authorization_requests"
    ADD COLUMN "teams" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "agent_authorization_requests" r
SET "teams" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'teamId', t."team_id"::text,
            'projectId', t."project_id"::text,
            'uoaIdentity', t."uoa_identity",
            'createdAt', to_char(t."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY t."created_at" ASC
    )
    FROM "agent_authorization_teams" t
    WHERE t."request_id" = r."id"
), '[]'::jsonb);

DROP TABLE "agent_authorization_teams";

-- 8. SiteAgentHostAuthorization -> site_agent_installations.{host_authorization_id, host_authorization}
ALTER TABLE "site_agent_installations"
    ADD COLUMN "host_authorization_id" UUID,
    ADD COLUMN "host_authorization" JSONB;

UPDATE "site_agent_installations" i
SET
    "host_authorization_id" = a."id",
    "host_authorization" = jsonb_build_object(
        'id', a."id"::text,
        'installationId', a."installation_id"::text,
        'revision', a."revision",
        'enabled', a."enabled",
        'issuer', a."issuer",
        'externalTenantRef', a."external_tenant_ref",
        'publicKey', a."public_key",
        'sponsorOrigin', a."sponsor_origin",
        'createdAt', to_char(a."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'updatedAt', to_char(a."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
FROM "site_agent_host_authorizations" a
WHERE a."installation_id" = i."id";

CREATE UNIQUE INDEX "site_agent_installations_host_authorization_id_key"
    ON "site_agent_installations" ("host_authorization_id")
    WHERE "host_authorization_id" IS NOT NULL;

DROP TABLE "site_agent_host_authorizations";

-- 9. EmailSignatureChoice -> operation_receipts
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "status")
SELECT 'email_signature_choice', "team_id"::text, "user_id"::text, "signature_id"::text
FROM "email_signature_choices"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "email_signature_choices";

-- 10 & 11. EmailSignatureField -> email_signature_templates.fields & EmailSignatureValue -> operation_receipts
ALTER TABLE "email_signature_templates"
    ADD COLUMN "fields" JSONB NOT NULL DEFAULT '[]'::jsonb;

INSERT INTO "email_signature_templates" ("organization_id", "created_at", "updated_at")
SELECT DISTINCT "organization_id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "email_signature_fields"
ON CONFLICT ("organization_id") DO NOTHING;

UPDATE "email_signature_templates" t
SET "fields" = COALESCE((
    SELECT jsonb_agg(
        jsonb_build_object(
            'id', f."id"::text,
            'key', f."key",
            'label', f."label",
            'position', f."position",
            'createdAt', to_char(f."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) ORDER BY f."position" ASC, f."created_at" ASC
    )
    FROM "email_signature_fields" f
    WHERE f."organization_id" = t."organization_id"
), '[]'::jsonb);

INSERT INTO "operation_receipts" (
    "scope_kind", "scope_id", "operation_key", "organization_id", "payload", "updated_at"
)
SELECT
    'email_signature_values',
    "organization_id"::text,
    "user_id"::text,
    "organization_id",
    jsonb_object_agg("field_id"::text, "value"),
    MAX("updated_at")
FROM "email_signature_values"
GROUP BY "organization_id", "user_id"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "email_signature_values";
DROP TABLE "email_signature_fields";

-- 12. EmailSuppression -> operation_receipts
INSERT INTO "operation_receipts" (
    "id", "scope_kind", "scope_id", "operation_key", "status", "input_hash", "expires_at", "created_at", "updated_at"
)
SELECT
    "id",
    'email_suppression',
    'global',
    "address",
    "reason",
    "detail",
    "occurred_at",
    "created_at",
    "created_at"
FROM "email_suppressions"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "email_suppressions";

-- 13. CommsContactLanguagePolicy -> comms_contacts.language_policy
ALTER TABLE "comms_contacts"
    ADD COLUMN "language_policy" JSONB;

UPDATE "comms_contacts" c
SET "language_policy" = jsonb_build_object(
    'languages', to_jsonb(p."languages"),
    'preferredLanguage', p."preferred_language",
    'handling', p."handling",
    'revision', p."revision",
    'updatedByUserId', p."updated_by_user_id"::text,
    'createdAt', to_char(p."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', to_char(p."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
FROM "comms_contact_language_policies" p
WHERE p."contact_id" = c."id";

DROP TABLE "comms_contact_language_policies";

-- 14. AgentSkillPolicy -> agents.skill_policy
ALTER TABLE "agents"
    ADD COLUMN "skill_policy" JSONB;

UPDATE "agents" a
SET "skill_policy" = jsonb_build_object(
    'mode', p."mode",
    'revision', p."revision",
    'unavailableSelections', p."unavailable_selections",
    'updatedAt', to_char(p."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
FROM "agent_skill_policies" p
WHERE p."agent_id" = a."id";

DROP TABLE "agent_skill_policies";

-- 15. CommsTranslationPolicy -> teams.comms_translation_policy
ALTER TABLE "teams"
    ADD COLUMN "comms_translation_policy" JSONB;

UPDATE "teams" t
SET "comms_translation_policy" = jsonb_build_object(
    'enabled', p."enabled",
    'modelTier', p."model_tier"::text,
    'provider', p."provider",
    'model', p."model",
    'revision', p."revision",
    'updatedByActorId', p."updated_by_actor_id",
    'createdAt', to_char(p."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', to_char(p."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
FROM "comms_translation_policies" p
WHERE p."team_id" = t."id";

DROP TABLE "comms_translation_policies";

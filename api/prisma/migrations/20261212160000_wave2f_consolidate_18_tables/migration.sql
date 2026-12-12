-- Wave 2F: Consolidate 18 low-touch / 1:1 / leaf / receipt / ephemeral tables (559 -> 541, -106 cumulative, -16.4%)
-- Also drops 4 single-table PG enums (CommsMetaConnectStatus, PushSendClaimState,
-- CommsContactJudgementVerdict, BrowserCookieImportState).

-- 1. CommsMetaConnectSession -> EphemeralAuthToken
INSERT INTO "ephemeral_auth_tokens" (
  "kind", "lookup_key", "organization_id", "user_id", "subject_id",
  "payload", "secret_ciphertext", "key_version", "expires_at", "consumed_at", "created_at"
)
SELECT
  'comms_meta_connect_session',
  "state_token",
  "organization_id",
  "user_id",
  "id"::text,
  jsonb_build_object(
    'id', "id"::text,
    'redirectUri', "redirect_uri",
    'status', "status"::text,
    'failureCode', "failure_code",
    'updatedAt', "updated_at"
  ),
  "discovery_ciphertext",
  "key_version",
  "expires_at",
  CASE WHEN "status"::text = 'completed' THEN "updated_at" ELSE NULL END,
  "created_at"
FROM "comms_meta_connect_sessions"
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

DROP TABLE "comms_meta_connect_sessions";
DROP TYPE "CommsMetaConnectStatus";

-- 2. LocalInferenceChallenge -> EphemeralAuthToken
INSERT INTO "ephemeral_auth_tokens" (
  "kind", "lookup_key", "organization_id", "user_id", "subject_id",
  "payload", "expires_at", "consumed_at", "created_at"
)
SELECT
  'local_inference_challenge',
  "digest",
  "organization_id",
  NULL,
  "host_id"::text,
  jsonb_build_object(
    'id', "id"::text,
    'bindingId', "binding_id"::text,
    'subjectDigest', "subject_digest",
    'purpose', "purpose",
    'connectionEpoch', "connection_epoch"
  ),
  "expires_at",
  "consumed_at",
  "created_at"
FROM "local_inference_challenges"
ON CONFLICT ("kind", "lookup_key") DO NOTHING;

DROP TABLE "local_inference_challenges";

-- 3. CommsCrmCreateAttempt -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "input_hash", "status", "payload", "expires_at", "created_at", "updated_at"
)
SELECT
  'comms_crm_create_attempt',
  "organization_id"::text || ':' || "team_id"::text || ':' || "actor_id",
  "key",
  "id",
  "organization_id",
  "input_hash",
  "state",
  jsonb_build_object(
    'teamId', "team_id"::text,
    'actorId', "actor_id",
    'subject', "subject",
    'authorityId', "authority_id"::text,
    'authorityHash', "authority_hash",
    'objectId', "object_id",
    'schemaVersion', "schema_version",
    'pendingToken', "pending_token",
    'recordId', "record_id",
    'finishedAt', "finished_at"
  ),
  "pending_token_expires_at",
  "created_at",
  COALESCE("finished_at", "created_at")
FROM "comms_crm_create_attempts"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "comms_crm_create_attempts";

-- 4. KnowledgePageCreationReceipt -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "input_hash", "status", "payload", "created_at", "updated_at"
)
SELECT
  'knowledge_page_creation',
  "organization_id"::text || ':' || "team_id"::text || ':' || "actor_type" || ':' || "actor_id" || ':' || "space_id"::text,
  "key"::text,
  "id",
  "organization_id",
  "input_hash",
  "created_version_id"::text,
  jsonb_build_object(
    'teamId', "team_id"::text,
    'actorType', "actor_type",
    'actorId', "actor_id",
    'spaceId', "space_id"::text,
    'contentHash', "content_hash",
    'pageId', "page_id"::text,
    'parentPageId', "parent_page_id"::text,
    'createdRevision', "created_revision",
    'createdVersionId', "created_version_id"::text
  ),
  "created_at",
  "created_at"
FROM "knowledge_page_creation_receipts"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "knowledge_page_creation_receipts";

-- 5. PushSendClaim -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "status", "payload", "expires_at", "created_at", "updated_at"
)
SELECT
  'push_send_claim',
  "organization_id"::text || ':' || "notification_key",
  "endpoint_key",
  "id",
  "organization_id",
  "state"::text,
  jsonb_build_object('provider', "provider"::text),
  "claimed_at",
  "claimed_at",
  "claimed_at"
FROM "push_send_claims"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "push_send_claims";
DROP TYPE "PushSendClaimState";

-- 6. AgentCoreDocumentMigration -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "input_hash", "payload", "created_at", "updated_at"
)
SELECT
  'agent_core_document_migration',
  'agent',
  "agent_id"::text,
  "id",
  "organization_id",
  "source_hash",
  jsonb_build_object(
    'documentCount', "document_count",
    'migratedAt', "migrated_at"
  ),
  "migrated_at",
  "migrated_at"
FROM "agent_core_document_migrations"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "agent_core_document_migrations";

-- 7. CommsContactJudgement -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "status", "payload", "created_at", "updated_at"
)
SELECT
  'comms_contact_judgement',
  "pair_key",
  "input_hash",
  "id",
  "organization_id",
  "verdict"::text,
  jsonb_build_object(
    'teamId', "team_id"::text,
    'contactId', "contact_id"::text,
    'otherContactId', "other_contact_id"::text,
    'reason', "reason",
    'model', "model",
    'provider', "provider",
    'promptVersion', "prompt_version",
    'originUserId', "origin_user_id"::text,
    'judgedAt', "judged_at"
  ),
  "judged_at",
  "judged_at"
FROM "comms_contact_judgements"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "comms_contact_judgements";
DROP TYPE "CommsContactJudgementVerdict";

-- 8. BrowserCookieImport -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "status", "payload", "expires_at", "created_at", "updated_at"
)
SELECT
  'browser_cookie_import',
  "executor_id"::text,
  "id"::text,
  "id",
  "organization_id",
  "state"::text,
  jsonb_build_object(
    'actorId', "actor_id"::text,
    'agentId', "agent_id"::text,
    'threadId', "thread_id"::text,
    'teamId', "team_id"::text,
    'origins', to_jsonb("origins"),
    'billingIdentity', "billing_identity",
    'claimedAt', "claimed_at",
    'importedAt', "imported_at",
    'errorCode', "error_code"
  ),
  "expires_at",
  "created_at",
  "updated_at"
FROM "browser_cookie_imports"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "browser_cookie_imports";
DROP TYPE "BrowserCookieImportState";

-- 9. NewsletterSubscriberAlertDelivery -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id",
  "status", "payload", "expires_at", "created_at", "updated_at"
)
SELECT
  'newsletter_subscriber_alert_delivery',
  "preference_id"::text,
  CASE
    WHEN "event_id" IS NOT NULL THEN 'event:' || "event_id"::text
    ELSE 'window:' || to_char("window_end" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  END,
  "id",
  "state",
  jsonb_build_object(
    'eventId', "event_id"::text,
    'cadence', "cadence",
    'channel', "channel",
    'windowEnd', "window_end",
    'count', "count",
    'latestEventId', "latest_event_id"::text,
    'claimedAt', "claimed_at",
    'deliveredAt', "delivered_at"
  ),
  "due_at",
  "created_at",
  COALESCE("delivered_at", "claimed_at", "created_at")
FROM "newsletter_subscriber_alert_deliveries"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "newsletter_subscriber_alert_deliveries";

-- 10. ModelSubscriptionVaultTombstone -> OperationReceipt
INSERT INTO "operation_receipts" (
  "scope_kind", "scope_id", "operation_key", "id", "organization_id",
  "status", "payload", "created_at", "updated_at"
)
SELECT
  'model_subscription_vault_tombstone',
  "organization_id"::text,
  "id"::text,
  "id",
  "organization_id",
  CASE WHEN "deleted_at" IS NOT NULL THEN 'deleted' ELSE 'pending' END,
  jsonb_build_object(
    'userId', "user_id"::text,
    'vaultSecretName', "vault_secret_name",
    'attempts', "attempts",
    'lastError', "last_error",
    'deletedAt', "deleted_at"
  ),
  "created_at",
  "updated_at"
FROM "model_subscription_vault_tombstones"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;

DROP TABLE "model_subscription_vault_tombstones";

-- 11. CommsWhatsAppConnection -> CommsEndpoint.{whatsapp_phone_id, whatsapp_connection}
ALTER TABLE "comms_endpoints"
  ADD COLUMN "whatsapp_phone_id" TEXT,
  ADD COLUMN "whatsapp_connection" JSONB;

UPDATE "comms_endpoints" e
SET
  "whatsapp_phone_id" = w."phone_id",
  "whatsapp_connection" = jsonb_build_object(
    'businessId', w."business_id",
    'phoneId', w."phone_id",
    'tokenCiphertext', w."token_ciphertext",
    'subscribedAt', w."subscribed_at",
    'setupClaimId', w."setup_claim_id"::text,
    'setupRetryAt', w."setup_retry_at"
  )
FROM "comms_whatsapp_connections" w
WHERE w."endpoint_id" = e."id";

CREATE UNIQUE INDEX "comms_endpoints_whatsapp_phone_id_key" ON "comms_endpoints"("whatsapp_phone_id");

DROP TABLE "comms_whatsapp_connections";

-- 12. PhoneVoiceBinding -> SmsAllocation.{voice_binding_agent_id, voice_binding}
ALTER TABLE "sms_allocations"
  ADD COLUMN "voice_binding_agent_id" UUID,
  ADD COLUMN "voice_binding" JSONB;

UPDATE "sms_allocations" a
SET
  "voice_binding_agent_id" = b."agent_id",
  "voice_binding" = jsonb_build_object(
    'id', b."id"::text,
    'agentId', b."agent_id"::text,
    'revision', b."revision",
    'inboundEnabled', b."inbound_enabled",
    'outboundEnabled', b."outbound_enabled",
    'transferNumber', b."transfer_number",
    'providerVerifiedAt', b."provider_verified_at",
    'createdAt', b."created_at",
    'updatedAt', b."updated_at"
  )
FROM "phone_voice_bindings" b
WHERE b."allocation_id" = a."id";

CREATE INDEX "sms_allocations_voice_binding_agent_id_idx" ON "sms_allocations"("voice_binding_agent_id");
ALTER TABLE "sms_allocations"
  ADD CONSTRAINT "sms_allocations_voice_binding_agent_id_fkey"
  FOREIGN KEY ("voice_binding_agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP TABLE "phone_voice_bindings";

-- 13. AgentAuthorizationMailbox -> AgentAuthorizationRequest.mailboxes
ALTER TABLE "agent_authorization_requests"
  ADD COLUMN "mailboxes" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "agent_authorization_requests" r
SET "mailboxes" = agg.rows
FROM (
  SELECT
    "request_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id"::text,
        'teamId', "team_id"::text,
        'source', "source"::text,
        'mailboxConnectionId', "mailbox_connection_id"::text,
        'commsConnectionId', "comms_connection_id"::text,
        'ownerUserId', "owner_user_id"::text,
        'sourceRevision', "source_revision",
        'providerAccountId', "provider_account_id",
        'createdAt', "created_at"
      )
      ORDER BY "created_at" ASC, "id" ASC
    ) AS rows
  FROM "agent_authorization_mailboxes"
  GROUP BY "request_id"
) agg
WHERE agg."request_id" = r."id";

DROP TABLE "agent_authorization_mailboxes";

-- 14. OutreachRendering -> OutreachBatch.renderings
ALTER TABLE "outreach_batches"
  ADD COLUMN "renderings" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "outreach_batches" b
SET "renderings" = agg.rows
FROM (
  SELECT
    "batch_id",
    jsonb_agg(
      jsonb_build_object(
        'language', "language",
        'subject', "subject",
        'body', "body",
        'translatedFromRevision', "translated_from_revision",
        'variantId', "variant_id"::text,
        'createdAt', "created_at"
      )
      ORDER BY "language" ASC
    ) AS rows
  FROM "outreach_renderings"
  GROUP BY "batch_id"
) agg
WHERE agg."batch_id" = b."id";

DROP TABLE "outreach_renderings";

-- 15. VoiceToolCall -> VoiceSession.tool_calls
ALTER TABLE "voice_sessions"
  ADD COLUMN "tool_calls" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "voice_sessions" s
SET "tool_calls" = agg.rows
FROM (
  SELECT
    "voice_session_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id"::text,
        'providerCallId', "provider_call_id",
        'toolName', "tool_name",
        'argumentsHash', "arguments_hash",
        'result', "result",
        'createdAt', "created_at"
      )
      ORDER BY "created_at" ASC, "id" ASC
    ) AS rows
  FROM "voice_tool_calls"
  GROUP BY "voice_session_id"
) agg
WHERE agg."voice_session_id" = s."id";

DROP TABLE "voice_tool_calls";

-- 16. AgentTodoStep -> AgentTodo.steps
ALTER TABLE "agent_todos"
  ADD COLUMN "steps" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "agent_todos" t
SET "steps" = agg.rows
FROM (
  SELECT
    "todo_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id"::text,
        'sequence', "sequence",
        'key', "key",
        'title', "title",
        'instructions', "instructions",
        'status', "status"::text,
        'note', "note",
        'progress', "progress",
        'updatedByActorType', "updated_by_actor_type"::text,
        'updatedByActorId', "updated_by_actor_id"::text,
        'completedAt', "completed_at"
      )
      ORDER BY "sequence" ASC
    ) AS rows
  FROM "agent_todo_steps"
  GROUP BY "todo_id"
) agg
WHERE agg."todo_id" = t."id";

DROP TABLE "agent_todo_steps";

-- 17. RunCoreDocumentSnapshot -> Run.{core_document_snapshots, core_document_version_ids}
ALTER TABLE "runs"
  ADD COLUMN "core_document_snapshots" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "core_document_version_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

UPDATE "runs" r
SET
  "core_document_snapshots" = agg.rows,
  "core_document_version_ids" = agg.version_ids
FROM (
  SELECT
    "run_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id"::text,
        'versionId', "version_id"::text,
        'role', "role"::text,
        'createdAt', "created_at"
      )
      ORDER BY "created_at" ASC, "id" ASC
    ) AS rows,
    array_agg(DISTINCT "version_id") AS version_ids
  FROM "run_core_document_snapshots"
  GROUP BY "run_id"
) agg
WHERE agg."run_id" = r."id";

CREATE INDEX "runs_core_document_version_ids_gin_idx" ON "runs" USING GIN ("core_document_version_ids");

DROP TABLE "run_core_document_snapshots";

-- 18. AgentListingFindingDecision -> AgentListingVersion.finding_decisions
ALTER TABLE "agent_listing_versions"
  ADD COLUMN "finding_decisions" JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE "agent_listing_versions" v
SET "finding_decisions" = agg.rows
FROM (
  SELECT
    "version_id",
    jsonb_agg(
      jsonb_build_object(
        'id', "id"::text,
        'itemId', "item_id"::text,
        'findingId', "finding_id",
        'itemDigest', "item_digest",
        'decidedByUserId', "decided_by_user_id"::text,
        'decidedAt', "decided_at"
      )
      ORDER BY "decided_at" ASC, "id" ASC
    ) AS rows
  FROM "agent_listing_finding_decisions"
  GROUP BY "version_id"
) agg
WHERE agg."version_id" = v."id";

DROP TABLE "agent_listing_finding_decisions";

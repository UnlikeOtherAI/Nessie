-- Wave 2B:
-- Inline 13 zero-trigger 1:1 satellite tables directly onto their parent tables,
-- move singleton `platform_banners` into `system_cursors`, and move
-- `email_trigger_reply_owners` into `operation_receipts`. (-15 net tables)

-- 1. AgentTelephoneVoice -> agents.telephone_voice
ALTER TABLE "agents" ADD COLUMN "telephone_voice" JSONB;
UPDATE "agents" a
SET "telephone_voice" = jsonb_build_object(
    'provider', v."provider",
    'model', v."model",
    'voice', v."voice",
    'enabled', v."enabled",
    'updatedAt', to_char(v."updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
FROM "agent_telephone_voice" v
WHERE v."agent_id" = a."id";
DROP TABLE "agent_telephone_voice";

-- 2. PlatformNewsImage -> platform_news_articles.{image_mime, image_bytes}
ALTER TABLE "platform_news_articles"
    ADD COLUMN "image_mime" TEXT,
    ADD COLUMN "image_bytes" BYTEA;
UPDATE "platform_news_articles" a
SET "image_mime" = i."mime", "image_bytes" = i."bytes"
FROM "platform_news_images" i
WHERE i."article_id" = a."id";
DROP TABLE "platform_news_images";

-- 3. PlatformNewsReadState -> users.{platform_news_last_seen_version, platform_news_notifications_muted}
ALTER TABLE "users"
    ADD COLUMN "platform_news_last_seen_version" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "platform_news_notifications_muted" BOOLEAN NOT NULL DEFAULT false;
UPDATE "users" u
SET "platform_news_last_seen_version" = s."last_seen_publication_version",
    "platform_news_notifications_muted" = s."notifications_muted"
FROM "platform_news_read_states" s
WHERE s."user_id" = u."id";
DROP TABLE "platform_news_read_states";

-- 4. PlatformBanner -> system_cursors (namespace = 'platform_banner', scope_key = 'current')
INSERT INTO "system_cursors" ("namespace", "scope_key", "metadata", "updated_at")
SELECT
    'platform_banner',
    "id",
    jsonb_build_object(
        'text', "text",
        'linkUrl', "link_url",
        'active', "active",
        'revision', "revision"::text
    ),
    "updated_at"
FROM "platform_banners"
ON CONFLICT ("namespace", "scope_key") DO NOTHING;
DROP TABLE "platform_banners";

-- 5. OutreachSettings -> teams.outreach_settings
-- 6. TeamCustomDomain -> teams.custom_domain_*
ALTER TABLE "teams"
    ADD COLUMN "outreach_settings" JSONB,
    ADD COLUMN "custom_domain_hostname" TEXT,
    ADD COLUMN "custom_domain_challenge" TEXT,
    ADD COLUMN "custom_domain_active_hostname" TEXT,
    ADD COLUMN "custom_domain_active_challenge" TEXT;

UPDATE "teams" t
SET "outreach_settings" = jsonb_build_object(
    'smsOptOutLine', o."sms_opt_out_line",
    'maxRecipientsPerBatch', o."max_recipients_per_batch"
)
FROM "outreach_settings" o
WHERE o."team_id" = t."id";

UPDATE "teams" t
SET "custom_domain_hostname" = d."hostname",
    "custom_domain_challenge" = d."challenge",
    "custom_domain_active_hostname" = d."active_hostname",
    "custom_domain_active_challenge" = d."active_challenge"
FROM "team_custom_domains" d
WHERE d."team_id" = t."id";

CREATE UNIQUE INDEX "teams_custom_domain_active_hostname_key"
    ON "teams"("custom_domain_active_hostname")
    WHERE "custom_domain_active_hostname" IS NOT NULL;

DROP TABLE "outreach_settings";
DROP TABLE "team_custom_domains";

-- 7. EmailTriggerReplyOwner -> operation_receipts
INSERT INTO "operation_receipts" ("scope_kind", "scope_id", "operation_key", "input_hash")
SELECT 'email_trigger_reply_owner', 'global', "key", "trigger_id"::text
FROM "email_trigger_reply_owners"
ON CONFLICT ("scope_kind", "scope_id", "operation_key") DO NOTHING;
DROP TABLE "email_trigger_reply_owners";

-- 8. ExecutorCodingCloseInventory -> executors.coding_close_inventory
ALTER TABLE "executors" ADD COLUMN "coding_close_inventory" JSONB;
UPDATE "executors" e
SET "coding_close_inventory" = jsonb_build_object(
    'connectionEpoch', i."connection_epoch"::text,
    'inventoryId', i."inventory_id"::text,
    'observedAt', to_char(i."observed_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'previousAt', CASE WHEN i."previous_at" IS NOT NULL THEN to_char(i."previous_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
    'receivedRows', i."received_rows",
    'confirmedAfter', CASE WHEN i."confirmed_after" IS NOT NULL THEN to_char(i."confirmed_after" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END
)
FROM "executor_coding_close_inventories" i
WHERE i."executor_id" = e."id";
DROP TABLE "executor_coding_close_inventories";

-- 9. KelpieJobImage -> kelpie_jobs.{image_attachment_id, image_mime_type, image_byte_length}
ALTER TABLE "kelpie_jobs"
    ADD COLUMN "image_attachment_id" UUID,
    ADD COLUMN "image_mime_type" TEXT,
    ADD COLUMN "image_byte_length" BIGINT;

UPDATE "kelpie_jobs" j
SET "image_attachment_id" = i."attachment_id",
    "image_mime_type" = i."mime_type",
    "image_byte_length" = i."byte_length"
FROM "kelpie_job_images" i
WHERE i."job_id" = j."id";

CREATE UNIQUE INDEX "kelpie_jobs_image_attachment_id_key"
    ON "kelpie_jobs"("image_attachment_id")
    WHERE "image_attachment_id" IS NOT NULL;

ALTER TABLE "kelpie_jobs"
    ADD CONSTRAINT "kelpie_jobs_image_attachment_id_fkey"
    FOREIGN KEY ("image_attachment_id") REFERENCES "attachments"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

DROP TABLE "kelpie_job_images";

-- 10. WebPicture -> attachments.web_picture_source_url
ALTER TABLE "attachments" ADD COLUMN "web_picture_source_url" TEXT;
UPDATE "attachments" a
SET "web_picture_source_url" = w."source_url"
FROM "web_pictures" w
WHERE w."attachment_id" = a."id";
DROP TABLE "web_pictures";

-- 11. NewsletterListAgent -> comms_contact_lists.default_agent_id
ALTER TABLE "comms_contact_lists" ADD COLUMN "default_agent_id" UUID;
UPDATE "comms_contact_lists" l
SET "default_agent_id" = n."agent_id"
FROM "newsletter_list_agents" n
WHERE n."list_id" = l."id";
ALTER TABLE "comms_contact_lists"
    ADD CONSTRAINT "comms_contact_lists_default_agent_id_fkey"
    FOREIGN KEY ("default_agent_id") REFERENCES "agents"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
DROP TABLE "newsletter_list_agents";

-- 12. MessageReferenceList -> messages.reference_sources
ALTER TABLE "messages" ADD COLUMN "reference_sources" JSONB;
UPDATE "messages" m
SET "reference_sources" = r."sources"
FROM "message_reference_lists" r
WHERE r."message_id" = m."id";
DROP TABLE "message_reference_lists";

-- 13. McpServerHealth -> mcp_catalog_entries.{health, health_reachable, health_checked_at}
ALTER TABLE "mcp_catalog_entries"
    ADD COLUMN "health" JSONB,
    ADD COLUMN "health_reachable" BOOLEAN,
    ADD COLUMN "health_checked_at" TIMESTAMP(3);

UPDATE "mcp_catalog_entries" e
SET "health" = jsonb_build_object(
        'reachable', h."reachable",
        'initializationSuccessful', h."initialization_successful",
        'latencyMs', h."latency_ms",
        'toolCount', h."tool_count",
        'resourceCount', h."resource_count",
        'promptCount', h."prompt_count",
        'error', h."error"
    ),
    "health_reachable" = h."reachable",
    "health_checked_at" = h."checked_at"
FROM "mcp_server_health" h
WHERE h."catalog_entry_id" = e."id";

CREATE INDEX "mcp_catalog_entries_health_unreachable_idx"
    ON "mcp_catalog_entries"("id")
    WHERE "health_reachable" = false;

DROP TABLE "mcp_server_health";

-- 14. CommsCrmMessageReview -> comms_messages.crm_review_*
ALTER TABLE "comms_messages"
    ADD COLUMN "crm_review_status" TEXT,
    ADD COLUMN "crm_review_generation" UUID,
    ADD COLUMN "crm_reviewed_at" TIMESTAMP(3),
    ADD COLUMN "crm_context_reviewed_at" TIMESTAMP(3),
    ADD COLUMN "crm_review_last_error" TEXT,
    ADD COLUMN "crm_review_updated_at" TIMESTAMP(3);

UPDATE "comms_messages" m
SET "crm_review_status" = r."status",
    "crm_review_generation" = r."review_generation",
    "crm_reviewed_at" = r."reviewed_at",
    "crm_context_reviewed_at" = r."context_reviewed_at",
    "crm_review_last_error" = r."last_error",
    "crm_review_updated_at" = r."updated_at"
FROM "comms_crm_message_reviews" r
WHERE r."message_id" = m."id";

CREATE INDEX "comms_messages_crm_review_status_updated_idx"
    ON "comms_messages"("crm_review_status", "crm_review_updated_at")
    WHERE "crm_review_status" IS NOT NULL;

DROP TABLE "comms_crm_message_reviews";

-- 15. UoaTeamSwitchIntent -> uoa_session_credentials.pending_team_switch
ALTER TABLE "uoa_session_credentials" ADD COLUMN "pending_team_switch" JSONB;
UPDATE "uoa_session_credentials" c
SET "pending_team_switch" = jsonb_build_object(
    'familyId', i."family_id"::text,
    'userId', i."user_id"::text,
    'providerId', i."provider_id",
    'subject', i."subject",
    'sourceOrganizationId', i."source_organization_id",
    'sourceTeamId', i."source_team_id",
    'sourceTokenVersion', i."source_token_version",
    'sourceGeneration', i."source_generation",
    'sourceLocalTokenId', i."source_local_token_id"::text,
    'sourceUpstreamTokenHash', i."source_upstream_token_hash",
    'targetOrganizationId', i."target_organization_id",
    'targetTeamId', i."target_team_id"
)
FROM "uoa_team_switch_intents" i
WHERE i."family_id" = c."family_id";
DROP TABLE "uoa_team_switch_intents";

-- Facebook and Instagram channels in Clients, and agents on them
-- (docs/plans/2026-09-28-comms/meta-channels.md §4 and
-- meta-channel-agents.md §2-§3). The enum values used here were added, alone,
-- by 20260928200000_comms_meta_enum_values.
--
-- Every column added to an existing table is nullable or defaulted: the
-- previous release's Prisma client keeps reading these tables during a
-- blue-green swap, and the upgrade path applies this on top of real rows.

-- CreateEnum
CREATE TYPE "CommsMetaConnectionStatus" AS ENUM ('active', 'needs_reauthorization', 'disconnected');

-- CreateEnum
CREATE TYPE "CommsMetaConnectStatus" AS ENUM ('pending', 'authorized', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "CommsAgentMode" AS ENUM ('on_request', 'draft', 'auto');

-- CreateTable
CREATE TABLE "comms_meta_page_connections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "page_id" TEXT NOT NULL,
    "page_name" TEXT NOT NULL,
    "page_username" TEXT,
    "instagram_account_id" TEXT,
    "instagram_username" TEXT,
    "status" "CommsMetaConnectionStatus" NOT NULL DEFAULT 'active',
    "status_reason" TEXT,
    "granted_scopes" TEXT[],
    "page_tasks" TEXT[],
    "connected_by_user_id" UUID NOT NULL,
    "subscribed_at" TIMESTAMP(3),
    "last_verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_meta_page_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_meta_page_credentials" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "page_token_ciphertext" TEXT NOT NULL,
    "key_version" TEXT NOT NULL DEFAULT 'legacy',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_meta_page_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_meta_connect_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "state_token" TEXT NOT NULL,
    "redirect_uri" TEXT NOT NULL,
    "status" "CommsMetaConnectStatus" NOT NULL DEFAULT 'pending',
    "failure_code" TEXT,
    "discovery_ciphertext" TEXT,
    "key_version" TEXT NOT NULL DEFAULT 'legacy',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_meta_connect_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_endpoint_agent_access" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "mode" "CommsAgentMode" NOT NULL DEFAULT 'on_request',
    "granted_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_endpoint_agent_access_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "comms_endpoints" ADD COLUMN     "meta_page_connection_id" UUID,
ADD COLUMN     "room_channel_id" UUID,
ADD COLUMN     "health_revision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "comms_streams" ADD COLUMN     "customer_display_name" TEXT,
ADD COLUMN     "customer_profile_checked_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "comms_conversations" ADD COLUMN     "agent_thread_id" UUID,
ADD COLUMN     "automation_paused_reason" TEXT,
ADD COLUMN     "automation_paused_detail" TEXT;

-- AlterTable
ALTER TABLE "comms_messages" ADD COLUMN     "author_agent_id" UUID,
ADD COLUMN     "attachment_summary" JSONB,
ADD COLUMN     "provider_deleted_at" TIMESTAMP(3),
ADD COLUMN     "delivery_error_code" TEXT,
ADD COLUMN     "dispatched_at" TIMESTAMP(3);

-- AlterTable: an agent's decision has no user actor.
ALTER TABLE "comms_activities" ADD COLUMN     "actor_agent_id" UUID,
ALTER COLUMN "actor_user_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "user_alerts" ADD COLUMN     "comms_endpoint_id" UUID,
ADD COLUMN     "comms_conversation_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "comms_meta_page_connections_organization_id_page_id_key" ON "comms_meta_page_connections"("organization_id", "page_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_meta_page_credentials_connection_id_key" ON "comms_meta_page_credentials"("connection_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_meta_connect_sessions_state_token_key" ON "comms_meta_connect_sessions"("state_token");

-- CreateIndex
CREATE INDEX "comms_meta_connect_sessions_organization_id_user_id_idx" ON "comms_meta_connect_sessions"("organization_id", "user_id");

-- CreateIndex
CREATE INDEX "comms_meta_connect_sessions_expires_at_idx" ON "comms_meta_connect_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoint_agent_access_endpoint_id_agent_id_key" ON "comms_endpoint_agent_access"("endpoint_id", "agent_id");

-- CreateIndex
CREATE INDEX "comms_endpoint_agent_access_organization_id_agent_id_idx" ON "comms_endpoint_agent_access"("organization_id", "agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoints_room_channel_id_key" ON "comms_endpoints"("room_channel_id");

-- CreateIndex
CREATE INDEX "comms_endpoints_meta_page_connection_id_idx" ON "comms_endpoints"("meta_page_connection_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_conversations_agent_thread_id_key" ON "comms_conversations"("agent_thread_id");

-- CreateIndex
CREATE INDEX "user_alerts_comms_endpoint_id_idx" ON "user_alerts"("comms_endpoint_id");

-- CreateIndex
CREATE INDEX "user_alerts_comms_conversation_id_idx" ON "user_alerts"("comms_conversation_id");

-- AddForeignKey
ALTER TABLE "comms_meta_page_connections" ADD CONSTRAINT "comms_meta_page_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_meta_page_connections" ADD CONSTRAINT "comms_meta_page_connections_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_meta_page_credentials" ADD CONSTRAINT "comms_meta_page_credentials_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "comms_meta_page_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_meta_connect_sessions" ADD CONSTRAINT "comms_meta_connect_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_endpoint_agent_access" ADD CONSTRAINT "comms_endpoint_agent_access_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_endpoint_agent_access" ADD CONSTRAINT "comms_endpoint_agent_access_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey: the composite agent key carries the organisation, so an
-- access row cannot name an agent from another tenant.
ALTER TABLE "comms_endpoint_agent_access" ADD CONSTRAINT "comms_endpoint_agent_access_organization_id_agent_id_fkey" FOREIGN KEY ("organization_id", "agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey: RESTRICT, as `mailbox_connection_id` is — an endpoint's
-- credential store cannot vanish from under it.
ALTER TABLE "comms_endpoints" ADD CONSTRAINT "comms_endpoints_meta_page_connection_id_fkey" FOREIGN KEY ("meta_page_connection_id") REFERENCES "comms_meta_page_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_endpoints" ADD CONSTRAINT "comms_endpoints_room_channel_id_fkey" FOREIGN KEY ("room_channel_id") REFERENCES "channels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_conversations" ADD CONSTRAINT "comms_conversations_agent_thread_id_fkey" FOREIGN KEY ("agent_thread_id") REFERENCES "threads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_comms_endpoint_id_fkey" FOREIGN KEY ("comms_endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_comms_conversation_id_fkey" FOREIGN KEY ("comms_conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One owner per Facebook Page or Instagram account per deployment while it is
-- connected: two tenants answering one Page send customers two replies. A
-- structural refusal, not a check a caller can forget. Prisma cannot express a
-- partial index, so it lives only here.
CREATE UNIQUE INDEX "comms_endpoints_meta_single_owner"
  ON "comms_endpoints" ("provider", "external_account_id")
  WHERE "provider" IN ('facebook', 'instagram') AND "status" <> 'disconnected';

-- At most one agent per channel is woken by customers (`draft` or `auto`).
-- The access writer refuses a second one by name; this is the backstop.
CREATE UNIQUE INDEX "comms_endpoint_agent_access_one_responder"
  ON "comms_endpoint_agent_access" ("endpoint_id")
  WHERE "mode" IN ('draft', 'auto');

-- An endpoint points at one credential store: a mailbox or a Meta Page, never
-- both.
ALTER TABLE "comms_endpoints"
  ADD CONSTRAINT "comms_endpoints_one_credential_link_chk"
  CHECK ("mailbox_connection_id" IS NULL OR "meta_page_connection_id" IS NULL);

-- The channel surface rule learns the Clients agent activity room. Adding
-- `external_agent` to the enum without teaching this constraint once made every
-- external-agent DM insert fail; without this arm no `client_channel` room could
-- be created. Every pre-existing arm is reproduced verbatim from
-- 20260902190100_global_agent_foundation; only the `client_channel` arm is new.
ALTER TABLE "channels"
  DROP CONSTRAINT "channels_personal_assistant_surface_chk";

ALTER TABLE "channels"
  ADD CONSTRAINT "channels_personal_assistant_surface_chk"
  CHECK (
    (
      "system_channel_type" IS NULL
      AND (
        "dm_key" IS NULL
        OR "dm_key" NOT LIKE 'agent:%'
        OR (
          "type" = 'dm'
          AND "visibility" = 'private'
          AND "dm_key" ~ '^agent:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        )
      )
    )
    OR (
      "type" = 'dm'
      AND "visibility" = 'private'
      AND "dm_key" LIKE 'pa:%'
    )
    -- A first-party external product's per-user DM.
    OR (
      "system_channel_type" = 'external_agent'
      AND "type" = 'dm'
      AND "visibility" = 'private'
      AND "dm_key" LIKE 'extagent:%'
    )
    -- A hosted agent mailbox's operations room: an ordinary standard channel,
    -- never a DM, carrying no dm_key — the agent_mailboxes row owns the pairing.
    OR (
      "system_channel_type" = 'agent_email'
      AND "type" = 'standard'
      AND "dm_key" IS NULL
    )
    -- A global agent's per-user home DM. Keyed to its own system-channel type
    -- rather than a widened pattern, so a `gagent:` key can never appear on any
    -- other kind of channel.
    OR (
      "system_channel_type" = 'system_agent'
      AND "type" = 'dm'
      AND "visibility" = 'private'
      AND "dm_key" LIKE 'gagent:%'
    )
    -- A Clients channel's agent activity room: an ordinary standard channel,
    -- never a DM, carrying no dm_key — `comms_endpoints.room_channel_id` owns
    -- the pairing.
    OR (
      "system_channel_type" = 'client_channel'
      AND "type" = 'standard'
      AND "dm_key" IS NULL
    )
  );

-- CreateEnum
CREATE TYPE "CommsEndpointProvider" AS ENUM ('email', 'whatsapp', 'instagram');

-- CreateEnum
CREATE TYPE "CommsEndpointStatus" AS ENUM ('active', 'read_only', 'disconnected');

-- CreateEnum
CREATE TYPE "CommsConversationState" AS ENUM ('needs_reply', 'waiting_on_customer', 'snoozed', 'resolved', 'closed_inactivity', 'needs_routing');

-- CreateEnum
CREATE TYPE "CommsMessageKind" AS ENUM ('inbound', 'outbound', 'note');

-- CreateEnum
CREATE TYPE "CommsDeliveryState" AS ENUM ('pending', 'dispatching', 'sent', 'delivery_unknown', 'failed');

-- CreateEnum
CREATE TYPE "CommsCrmProvider" AS ENUM ('deepcrm', 'hubspot');

-- CreateEnum
CREATE TYPE "CommsCustomerVerification" AS ENUM ('suggested', 'linked', 'verified');

-- CreateTable
CREATE TABLE "comms_endpoints" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "provider" "CommsEndpointProvider" NOT NULL,
    "external_account_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "status" "CommsEndpointStatus" NOT NULL DEFAULT 'read_only',
    "mailbox_connection_id" UUID,
    "monitor_user_id" UUID,
    "history_cursor" TEXT,
    "history_complete_at" TIMESTAMP(3),
    "last_synced_at" TIMESTAMP(3),
    "last_sync_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_streams" (
    "id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "external_stream_id" TEXT NOT NULL,
    "customer_address" TEXT NOT NULL,
    "subject" TEXT,
    "send_claim_id" UUID,
    "send_claimed_at" TIMESTAMP(3),
    "send_claim_fence_revision" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_streams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_conversations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "state" "CommsConversationState" NOT NULL DEFAULT 'needs_reply',
    "assigned_user_id" UUID,
    "previous_assigned_user_id" UUID,
    "oldest_needs_reply_at" TIMESTAMP(3),
    "latest_message_at" TIMESTAMP(3),
    "snoozed_until" TIMESTAMP(3),
    "resolution_outcome" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "send_fence_revision" INTEGER NOT NULL DEFAULT 1,
    "automation_paused_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_conversation_streams" (
    "conversation_id" UUID NOT NULL,
    "stream_id" UUID NOT NULL,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comms_conversation_streams_pkey" PRIMARY KEY ("conversation_id","stream_id")
);

-- CreateTable
CREATE TABLE "comms_messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "stream_id" UUID,
    "provider_message_id" TEXT,
    "rfc_message_id" TEXT,
    "client_request_id" UUID,
    "send_action_id" UUID,
    "reply_to_message_id" UUID,
    "kind" "CommsMessageKind" NOT NULL,
    "body" TEXT NOT NULL,
    "author_user_id" UUID,
    "author_label" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "imported_at" TIMESTAMP(3),
    "delivery_state" "CommsDeliveryState",
    "no_reply_needed_at" TIMESTAMP(3),
    "replied_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comms_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_crm_authorities" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "external_org_id" TEXT,
    "external_team_id" TEXT,
    "provider" "CommsCrmProvider" NOT NULL,
    "connection_ref" TEXT NOT NULL,
    "object_type" TEXT,
    "display_name_attribute" TEXT,
    "email_attribute" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_crm_authorities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_customer_links" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "authority_id" UUID NOT NULL,
    "provider_record_id" TEXT NOT NULL,
    "record_type" TEXT NOT NULL,
    "verification" "CommsCustomerVerification" NOT NULL DEFAULT 'linked',
    "linked_by_user_id" UUID,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "comms_customer_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoints_mailbox_connection_id_key" ON "comms_endpoints"("mailbox_connection_id");

-- CreateIndex
CREATE INDEX "comms_endpoints_organization_id_team_id_status_idx" ON "comms_endpoints"("organization_id", "team_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoints_organization_id_provider_external_account_i_key" ON "comms_endpoints"("organization_id", "provider", "external_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_streams_endpoint_id_external_stream_id_key" ON "comms_streams"("endpoint_id", "external_stream_id");

-- CreateIndex
CREATE INDEX "comms_conversations_organization_id_state_oldest_needs_repl_idx" ON "comms_conversations"("organization_id", "state", "oldest_needs_reply_at");

-- CreateIndex
CREATE INDEX "comms_conversations_organization_id_assigned_user_id_state_idx" ON "comms_conversations"("organization_id", "assigned_user_id", "state");

-- CreateIndex
CREATE INDEX "comms_conversation_streams_stream_id_idx" ON "comms_conversation_streams"("stream_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_messages_client_request_id_key" ON "comms_messages"("client_request_id");

-- CreateIndex
CREATE INDEX "comms_messages_conversation_id_occurred_at_idx" ON "comms_messages"("conversation_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "comms_messages_stream_id_provider_message_id_key" ON "comms_messages"("stream_id", "provider_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_crm_authorities_organization_id_team_id_key" ON "comms_crm_authorities"("organization_id", "team_id");

-- CreateIndex
CREATE INDEX "comms_customer_links_authority_id_provider_record_id_idx" ON "comms_customer_links"("authority_id", "provider_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_customer_links_conversation_id_authority_id_record_ty_key" ON "comms_customer_links"("conversation_id", "authority_id", "record_type", "provider_record_id");

-- AddForeignKey
ALTER TABLE "comms_endpoints" ADD CONSTRAINT "comms_endpoints_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_endpoints" ADD CONSTRAINT "comms_endpoints_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_endpoints" ADD CONSTRAINT "comms_endpoints_mailbox_connection_id_fkey" FOREIGN KEY ("mailbox_connection_id") REFERENCES "mailbox_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_streams" ADD CONSTRAINT "comms_streams_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_conversations" ADD CONSTRAINT "comms_conversations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_conversation_streams" ADD CONSTRAINT "comms_conversation_streams_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_conversation_streams" ADD CONSTRAINT "comms_conversation_streams_stream_id_fkey" FOREIGN KEY ("stream_id") REFERENCES "comms_streams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_messages" ADD CONSTRAINT "comms_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_messages" ADD CONSTRAINT "comms_messages_stream_id_fkey" FOREIGN KEY ("stream_id") REFERENCES "comms_streams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_crm_authorities" ADD CONSTRAINT "comms_crm_authorities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_crm_authorities" ADD CONSTRAINT "comms_crm_authorities_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_customer_links" ADD CONSTRAINT "comms_customer_links_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_customer_links" ADD CONSTRAINT "comms_customer_links_authority_id_fkey" FOREIGN KEY ("authority_id") REFERENCES "comms_crm_authorities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

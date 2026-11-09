-- Clients › Outbox (docs/standards/clients-outbox.md): what an agent prepared
-- for a person to send, and the requests it was prepared for.

-- CreateTable
CREATE TABLE "outbox_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "requested_by_user_id" UUID,
    "thread_id" UUID,
    "card_message_id" UUID,
    "created_in_run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'to_review',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "recipient_address" TEXT NOT NULL,
    "recipient_name" TEXT NOT NULL,
    "recipient_business" TEXT,
    "recipient_role" TEXT,
    "reason" TEXT NOT NULL,
    "findings" JSONB NOT NULL DEFAULT '[]',
    "evidence" JSONB NOT NULL DEFAULT '[]',
    "agent_subject" TEXT,
    "agent_body" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "suggested_send_at" TIMESTAMP(3),
    "rewritten_at" TIMESTAMP(3),
    "sent_back_note" TEXT,
    "sent_back_at" TIMESTAMP(3),
    "sent_back_by_user_id" UUID,
    "sent_back_message_id" UUID,
    "scheduled_for" TIMESTAMP(3),
    "scheduled_by_user_id" UUID,
    "schedule_id" UUID,
    "schedule_authority" JSONB,
    "send_key" UUID,
    "claimed_at" TIMESTAMP(3),
    "sending_by_user_id" UUID,
    "sent_at" TIMESTAMP(3),
    "sent_by_user_id" UUID,
    "message_id" UUID,
    "conversation_id" UUID,
    "skipped_at" TIMESTAMP(3),
    "skipped_by_user_id" UUID,
    "failure_code" TEXT,
    "failed_at" TIMESTAMP(3),
    "prepared_in_run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbox_requests_organization_id_team_id_created_at_idx" ON "outbox_requests"("organization_id", "team_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_requests_created_in_run_id_title_key" ON "outbox_requests"("created_in_run_id", "title");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_items_send_key_key" ON "outbox_items"("send_key");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_items_message_id_key" ON "outbox_items"("message_id");

-- CreateIndex
CREATE INDEX "outbox_items_organization_id_team_id_status_created_at_idx" ON "outbox_items"("organization_id", "team_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "outbox_items_request_id_status_idx" ON "outbox_items"("request_id", "status");

-- CreateIndex
CREATE INDEX "outbox_items_status_scheduled_for_idx" ON "outbox_items"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "outbox_items_conversation_id_idx" ON "outbox_items"("conversation_id");

-- CreateIndex
CREATE INDEX "outbox_items_sent_back_message_id_idx" ON "outbox_items"("sent_back_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_items_request_id_recipient_address_key" ON "outbox_items"("request_id", "recipient_address");

-- AddForeignKey
ALTER TABLE "outbox_requests" ADD CONSTRAINT "outbox_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_requests" ADD CONSTRAINT "outbox_requests_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_requests" ADD CONSTRAINT "outbox_requests_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_items" ADD CONSTRAINT "outbox_items_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "outbox_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_items" ADD CONSTRAINT "outbox_items_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The closed vocabularies the code writes; a new word is a new migration.
ALTER TABLE "outbox_items" ADD CONSTRAINT "outbox_items_channel_check"
  CHECK ("channel" IN ('email', 'sms'));
ALTER TABLE "outbox_items" ADD CONSTRAINT "outbox_items_status_check"
  CHECK ("status" IN ('to_review', 'scheduled', 'with_agent', 'sending', 'sent', 'skipped'));
ALTER TABLE "outbox_items" ADD CONSTRAINT "outbox_items_failure_code_check"
  CHECK ("failure_code" IS NULL OR "failure_code" IN ('credits', 'address', 'held', 'sender', 'authorization', 'rejected', 'interrupted'));
-- A scheduled item always knows when, as whom and under which act it leaves.
ALTER TABLE "outbox_items" ADD CONSTRAINT "outbox_items_scheduled_check"
  CHECK ("status" <> 'scheduled' OR ("scheduled_for" IS NOT NULL AND "scheduled_by_user_id" IS NOT NULL AND "schedule_id" IS NOT NULL));
-- An item being sent always names its key, so what left can be read back.
ALTER TABLE "outbox_items" ADD CONSTRAINT "outbox_items_sending_check"
  CHECK ("status" NOT IN ('sending', 'sent') OR "send_key" IS NOT NULL);

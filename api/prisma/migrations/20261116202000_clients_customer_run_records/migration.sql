-- What a customer's run records through `clients_record`, and what each
-- inbound customer message's screening found
-- (docs/standards/clients-records.md, docs/plans/2026-11-16-sales-agent-in-app.md part 5).

SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- CreateEnum
CREATE TYPE "CommsRecordKind" AS ENUM ('outcome', 'note', 'return_at', 'notify', 'stage', 'follow_up');

-- CreateEnum
CREATE TYPE "CommsRecordStatus" AS ENUM ('applied', 'scheduled', 'woke', 'dropped', 'awaiting_approval', 'declined', 'expired', 'failed');

-- CreateEnum
CREATE TYPE "CommsScreeningVerdict" AS ENUM ('ordinary', 'instruction_to_agent', 'exfiltration', 'credential_phishing', 'link_lure', 'uncertain');

-- CreateTable
CREATE TABLE "comms_record_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "inbound_message_id" UUID NOT NULL,
    "stream_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "run_id" UUID,
    "customer_address" TEXT NOT NULL,
    "kind" "CommsRecordKind" NOT NULL,
    "value" JSONB NOT NULL,
    "status" "CommsRecordStatus" NOT NULL,
    "approval_request_id" UUID,
    "note_message_id" UUID,
    "wake_at" TIMESTAMP(3),
    "wake_kickoff_message_id" UUID,
    "applied_by_user_id" UUID,
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMP(3),

    CONSTRAINT "comms_record_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_message_screenings" (
    "message_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "verdict" "CommsScreeningVerdict",
    "probability" DOUBLE PRECISION,
    "findings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rubric_version" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "comms_message_screenings_pkey" PRIMARY KEY ("message_id"),
    CONSTRAINT "comms_message_screenings_state_check" CHECK ("state" IN ('pending', 'done', 'unavailable'))
);

-- CreateIndex
CREATE UNIQUE INDEX "comms_record_entries_approval_request_id_key" ON "comms_record_entries"("approval_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_record_entries_note_message_id_key" ON "comms_record_entries"("note_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_record_entries_wake_kickoff_message_id_key" ON "comms_record_entries"("wake_kickoff_message_id");

-- CreateIndex
CREATE INDEX "comms_record_entries_endpoint_id_kind_created_at_idx" ON "comms_record_entries"("endpoint_id", "kind", "created_at");

-- CreateIndex
CREATE INDEX "comms_record_entries_customer_idx" ON "comms_record_entries"("endpoint_id", "customer_address", "kind", "created_at");

-- CreateIndex
CREATE INDEX "comms_record_entries_team_kind_created_idx" ON "comms_record_entries"("organization_id", "team_id", "kind", "created_at");

-- CreateIndex
CREATE INDEX "comms_record_entries_organization_id_agent_id_idx" ON "comms_record_entries"("organization_id", "agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_record_entries_one_per_message_key" ON "comms_record_entries"("conversation_id", "inbound_message_id", "kind");

-- CreateIndex
CREATE INDEX "comms_message_screenings_conversation_id_idx" ON "comms_message_screenings"("conversation_id");

-- AddForeignKey
ALTER TABLE "comms_record_entries" ADD CONSTRAINT "comms_record_entries_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_record_entries" ADD CONSTRAINT "comms_record_entries_agent_fkey" FOREIGN KEY ("organization_id", "agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_record_entries" ADD CONSTRAINT "comms_record_entries_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_message_screenings" ADD CONSTRAINT "comms_message_screenings_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "comms_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

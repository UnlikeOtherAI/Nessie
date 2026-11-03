-- Customer services on a Clients channel
-- (docs/standards/clients-services.md, docs/plans/2026-11-03-customer-services.md).
--
-- The new `CommsActivityKind` value is added here but used by no DDL in this
-- file: PostgreSQL forbids using an enum value in the transaction that adds
-- it, and only this release's code writes a `service_request` activity.

-- AlterEnum
ALTER TYPE "CommsActivityKind" ADD VALUE 'service_request';

-- CreateEnum
CREATE TYPE "CommsServiceEffect" AS ENUM ('read', 'act');

-- CreateEnum
CREATE TYPE "CommsServiceIdentity" AS ENUM ('sender', 'none');

-- CreateEnum
CREATE TYPE "CommsServiceApproval" AS ENUM ('ask', 'automatic');

-- CreateEnum
CREATE TYPE "CommsServiceRequestStatus" AS ENUM ('proposed', 'awaiting_approval', 'running', 'done', 'not_possible', 'needs_person', 'failed', 'expired');

-- CreateTable
CREATE TABLE "comms_endpoint_services" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "procedure" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "capability" JSONB NOT NULL,
    "effect" "CommsServiceEffect" NOT NULL,
    "identity" "CommsServiceIdentity" NOT NULL,
    "approval" "CommsServiceApproval" NOT NULL,
    "limits" JSONB NOT NULL,
    "granted_by_user_id" UUID NOT NULL,
    "authorization_origin" JSONB,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "paused_at" TIMESTAMP(3),
    "health_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_endpoint_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_service_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "service_revision" INTEGER NOT NULL,
    "conversation_id" UUID NOT NULL,
    "inbound_message_id" UUID NOT NULL,
    "stream_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "customer_address" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "status" "CommsServiceRequestStatus" NOT NULL DEFAULT 'proposed',
    "approval_request_id" UUID,
    "run_id" UUID,
    "result" JSONB,
    "failure_reason" TEXT,
    "result_note_id" UUID,
    "reply_kickoff_message_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMP(3),

    CONSTRAINT "comms_service_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoint_services_endpoint_id_name_key" ON "comms_endpoint_services"("endpoint_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoint_services_scope_key" ON "comms_endpoint_services"("organization_id", "team_id", "endpoint_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_service_requests_approval_request_id_key" ON "comms_service_requests"("approval_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_service_requests_run_id_key" ON "comms_service_requests"("run_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_service_requests_reply_kickoff_message_id_key" ON "comms_service_requests"("reply_kickoff_message_id");

-- CreateIndex
CREATE INDEX "comms_service_requests_service_id_created_at_idx" ON "comms_service_requests"("service_id", "created_at");

-- CreateIndex
CREATE INDEX "comms_service_requests_endpoint_id_created_at_idx" ON "comms_service_requests"("endpoint_id", "created_at");

-- CreateIndex
CREATE INDEX "comms_service_requests_customer_created_idx" ON "comms_service_requests"("endpoint_id", "customer_address", "created_at");

-- CreateIndex
CREATE INDEX "comms_service_requests_organization_id_agent_id_idx" ON "comms_service_requests"("organization_id", "agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_service_requests_one_per_message_key" ON "comms_service_requests"("conversation_id", "inbound_message_id", "service_id");

-- CreateIndex
CREATE UNIQUE INDEX "comms_endpoints_organization_id_team_id_id_key" ON "comms_endpoints"("organization_id", "team_id", "id");

-- AddForeignKey
ALTER TABLE "comms_endpoint_services" ADD CONSTRAINT "comms_endpoint_services_endpoint_fkey" FOREIGN KEY ("organization_id", "team_id", "endpoint_id") REFERENCES "comms_endpoints"("organization_id", "team_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_service_requests" ADD CONSTRAINT "comms_service_requests_service_fkey" FOREIGN KEY ("organization_id", "team_id", "endpoint_id", "service_id") REFERENCES "comms_endpoint_services"("organization_id", "team_id", "endpoint_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_service_requests" ADD CONSTRAINT "comms_service_requests_agent_fkey" FOREIGN KEY ("organization_id", "agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_service_requests" ADD CONSTRAINT "comms_service_requests_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

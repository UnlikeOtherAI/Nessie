SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- Tickets created from a Clients conversation
-- (docs/standards/clients-conversation-tickets.md). Ids only.
CREATE TABLE "comms_conversation_tickets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "from_message_id" UUID,
    "to_message_id" UUID,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "comms_conversation_tickets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "comms_conversation_tickets_task_id_key" ON "comms_conversation_tickets"("task_id");
CREATE INDEX "comms_conversation_tickets_conversation_id_created_at_idx" ON "comms_conversation_tickets"("conversation_id", "created_at");
CREATE INDEX "comms_conversation_tickets_organization_id_idx" ON "comms_conversation_tickets"("organization_id");

ALTER TABLE "comms_conversation_tickets" ADD CONSTRAINT "comms_conversation_tickets_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_conversation_tickets" ADD CONSTRAINT "comms_conversation_tickets_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_conversation_tickets" ADD CONSTRAINT "comms_conversation_tickets_task_id_fkey"
  FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

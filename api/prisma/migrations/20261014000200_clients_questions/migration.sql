ALTER TABLE "comms_endpoint_agent_access"
  ADD COLUMN "question_channel_id" UUID,
  ADD COLUMN "question_revision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "agent_cards" ADD COLUMN "clients_question_card" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "comms_questions" (
  "id" UUID NOT NULL,
  "card_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "inbound_message_id" UUID NOT NULL,
  "stream_id" UUID NOT NULL,
  "customer_address" TEXT NOT NULL,
  "agent_id" UUID NOT NULL,
  "endpoint_id" UUID NOT NULL,
  "question_revision" INTEGER NOT NULL,
  "conversation_revision" INTEGER NOT NULL,
  "send_fence_revision" INTEGER NOT NULL,
  "answered_at" TIMESTAMP(3),
  "answer_note_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "comms_questions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "comms_questions_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "agent_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "comms_questions_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "comms_questions_card_id_key" ON "comms_questions"("card_id");
CREATE UNIQUE INDEX "comms_questions_customer_question_revision_key"
  ON "comms_questions"("conversation_id", "inbound_message_id", "agent_id", "question_revision", "conversation_revision");
CREATE INDEX "comms_questions_conversation_id_answered_at_idx" ON "comms_questions"("conversation_id", "answered_at");

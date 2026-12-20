-- A keyed opener owns one thread across retries, even when its original
-- default room disappears. Deleting that room cascades to the thread only.
CREATE TABLE "agent_conversation_start_receipts" (
  "user_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "client_message_id" TEXT NOT NULL,
  "input_hash" CHAR(64) NOT NULL,
  "channel_id" UUID NOT NULL,
  "thread_id" UUID,
  "message_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_conversation_start_receipts_pkey"
    PRIMARY KEY ("user_id", "team_id", "agent_id", "client_message_id"),
  CONSTRAINT "agent_conversation_start_receipts_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "agent_conversation_start_receipts_team_id_fkey" FOREIGN KEY ("team_id")
    REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "agent_conversation_start_receipts_agent_id_fkey" FOREIGN KEY ("agent_id")
    REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "agent_conversation_start_receipts_thread_id_fkey" FOREIGN KEY ("thread_id")
    REFERENCES "threads"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "agent_conversation_start_receipts_thread_id_key" ON "agent_conversation_start_receipts" ("thread_id");
CREATE INDEX "agent_conversation_start_receipts_team_id_idx" ON "agent_conversation_start_receipts" ("team_id");
CREATE INDEX "agent_conversation_start_receipts_agent_id_idx" ON "agent_conversation_start_receipts" ("agent_id");

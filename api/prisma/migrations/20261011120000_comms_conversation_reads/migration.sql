-- One person's read marker on a Clients conversation (docs/plans/2026-09-28-comms/inbox.md §6).
CREATE TABLE "comms_conversation_reads" (
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "last_read_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_conversation_reads_pkey" PRIMARY KEY ("conversation_id", "user_id")
);

CREATE INDEX "comms_conversation_reads_user_id_idx" ON "comms_conversation_reads"("user_id");

ALTER TABLE "comms_conversation_reads" ADD CONSTRAINT "comms_conversation_reads_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_conversation_reads" ADD CONSTRAINT "comms_conversation_reads_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

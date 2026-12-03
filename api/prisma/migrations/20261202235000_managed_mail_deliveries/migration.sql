ALTER TABLE "agent_triggers" ADD COLUMN "managed_source_key" TEXT;
CREATE UNIQUE INDEX "agent_triggers_managed_source_key_key" ON "agent_triggers" ("managed_source_key");
ALTER TABLE "comms_conversations" ADD COLUMN "reply_owner_agent_id" UUID;
CREATE TABLE "email_trigger_reply_owners" (
  "key" TEXT NOT NULL,
  "trigger_id" UUID NOT NULL,
  CONSTRAINT "email_trigger_reply_owners_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "email_trigger_reply_owners_trigger_id_fkey" FOREIGN KEY ("trigger_id")
    REFERENCES "agent_triggers" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "email_trigger_reply_owners_trigger_id_idx" ON "email_trigger_reply_owners" ("trigger_id");

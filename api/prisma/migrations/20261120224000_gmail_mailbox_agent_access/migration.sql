-- No existing mailbox acquires an agent grant during the upgrade.
CREATE TABLE "gmail_mailbox_agent_access" (
  "connection_id" UUID NOT NULL REFERENCES "comms_connections" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "agent_id" UUID NOT NULL REFERENCES "agents" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "owner_user_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("connection_id", "agent_id")
);
CREATE INDEX "gmail_mailbox_agent_access_agent_id_idx" ON "gmail_mailbox_agent_access" ("agent_id");

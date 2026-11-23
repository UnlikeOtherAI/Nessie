-- Every agent mailbox is addressed by its own id under the agent mail
-- subdomain (`{id}@agent.<base domain>`). Team and organisation labels no
-- longer appear in addresses, so the Personal Assistant naming assignments
-- that numbered colliding local parts have nothing left to number.
UPDATE "agent_mailboxes"
SET "address" = "id"::text || '@agent.' || regexp_replace("address", '^[^@]+@[^.@]+\.[^.@]+\.', '')
WHERE "domain_id" IS NULL AND "address" ~ '^[^@]+@[^.@]+\.[^.@]+\.[^@]+\.[^@]+$';

-- The sender name follows the agent's current name and team; a stored copy
-- would keep sending under a name the agent no longer has.
UPDATE "agent_mailboxes" SET "display_name" = NULL;

DROP TABLE "personal_assistant_mail_assignments";

-- What the agent does with incoming mail, written by the people who manage it.
ALTER TABLE "agent_mailboxes" ADD COLUMN "incoming_instructions" TEXT;

-- Senders a mailbox never accepts: an exact address or a whole `@domain`.
CREATE TABLE "email_blocked_senders" (
  "mailbox_id" UUID NOT NULL REFERENCES "agent_mailboxes"("id") ON DELETE CASCADE,
  "address" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "email_blocked_senders_pkey" PRIMARY KEY ("mailbox_id", "address")
);

-- Jev screens admitted mail before it is indexed or reaches the agent. Mail
-- already processed under the previous rules was admitted by them.
ALTER TABLE "email_message_processing"
  ADD COLUMN "screen_state" TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN "screen_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "screen_decision" JSONB;
UPDATE "email_message_processing" SET "screen_state" = 'safe';

-- Per-sender and per-mailbox receiving rate windows.
CREATE INDEX "email_messages_mailbox_id_from_address_created_at_idx"
  ON "email_messages" ("mailbox_id", "from_address", "created_at");
CREATE INDEX "email_messages_mailbox_id_created_at_idx"
  ON "email_messages" ("mailbox_id", "created_at");

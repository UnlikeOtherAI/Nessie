ALTER TABLE "comms_connections"
  ADD COLUMN "authorization_revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "transferred_at" TIMESTAMP(3);
CREATE TABLE "gmail_mailbox_transfers" (
  "id" UUID PRIMARY KEY,
  "source_id" UUID NOT NULL REFERENCES "comms_connections" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "recipient_user_id" UUID NOT NULL,
  "authorization_revision" INTEGER NOT NULL,
  "consent_origin" JSONB NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "gmail_mailbox_transfers_source_id_key" ON "gmail_mailbox_transfers" ("source_id");
CREATE INDEX "gmail_mailbox_transfers_recipient_user_id_expires_at_idx"
  ON "gmail_mailbox_transfers" ("recipient_user_id", "expires_at");

-- A Clients message's files: an app-enforced pointer, exactly like
-- `message_id` and `email_message_id` (docs/standards/file-storage.md).
ALTER TABLE "attachments" ADD COLUMN "comms_message_id" UUID;

CREATE INDEX "attachments_comms_message_id_idx" ON "attachments"("comms_message_id");

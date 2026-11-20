ALTER TABLE "outbox_items"
  ADD COLUMN "email_sender_endpoint_id" UUID,
  ADD COLUMN "email_sender_address" TEXT,
  ADD COLUMN "email_to" TEXT,
  ADD COLUMN "email_cc" TEXT;

ALTER TABLE "comms_messages"
  ADD COLUMN "additional_to_addresses" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

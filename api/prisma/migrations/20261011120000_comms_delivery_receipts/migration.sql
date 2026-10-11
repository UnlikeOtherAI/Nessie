-- Delivery and read receipts for Clients replies, and the claim that tells a
-- provider a person saw the customer's messages
-- (docs/standards/clients-meta-channels.md, "Receipts").
ALTER TABLE "comms_messages"
  ADD COLUMN "delivered_at" TIMESTAMP(3),
  ADD COLUMN "read_at" TIMESTAMP(3);

ALTER TABLE "comms_streams"
  ADD COLUMN "seen_marked_through_at" TIMESTAMP(3);

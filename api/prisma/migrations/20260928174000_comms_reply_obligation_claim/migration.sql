-- Capture the exact inbound obligations visible when a reply claims its stream.
-- Provider timestamps and random UUID order cannot identify late arrivals.
ALTER TABLE "comms_messages" ADD COLUMN "reply_claim_id" UUID;
CREATE INDEX "comms_messages_reply_claim_id_idx" ON "comms_messages"("reply_claim_id");

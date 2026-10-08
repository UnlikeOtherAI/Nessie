ALTER TABLE "comms_messages" ADD COLUMN "reply_settlement_id" UUID;
CREATE INDEX "comms_messages_reply_settlement_id_idx" ON "comms_messages"("reply_settlement_id");

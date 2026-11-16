-- Customer-run records, hardened (docs/standards/clients-records.md):
-- a `stage` or `follow_up` entry keeps the client record it was proposed for,
-- so Approve never lands on a record the conversation was relinked to since;
-- and each screening names its channel, so a channel's daily screening cap is
-- one indexed count.

SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- AlterTable
ALTER TABLE "comms_record_entries" ADD COLUMN "client_record_ref" JSONB;

-- AlterTable
ALTER TABLE "comms_message_screenings" ADD COLUMN "endpoint_id" UUID;

-- CreateIndex
CREATE INDEX "comms_message_screenings_endpoint_created_idx" ON "comms_message_screenings"("endpoint_id", "created_at");

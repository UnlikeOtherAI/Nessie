ALTER TABLE "phone_calls" ADD COLUMN "initiated_by_subject" TEXT;
CREATE TABLE "phone_call_transcripts" (
  "id" UUID NOT NULL, "call_id" UUID NOT NULL, "item_id" TEXT NOT NULL,
  "content_index" INTEGER NOT NULL, "text" TEXT NOT NULL,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "phone_call_transcripts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "phone_call_transcripts_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "phone_calls"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "phone_call_transcripts_call_id_item_id_content_index_key" ON "phone_call_transcripts"("call_id", "item_id", "content_index");
CREATE INDEX "phone_call_transcripts_call_id_received_at_idx" ON "phone_call_transcripts"("call_id", "received_at");
CREATE TABLE "phone_call_transfers" (
  "id" UUID NOT NULL, "call_id" UUID NOT NULL, "requested_by_subject" TEXT NOT NULL,
  "from_number" TEXT NOT NULL, "to_number" TEXT NOT NULL, "deadline" TIMESTAMP(3) NOT NULL,
  "max_duration_seconds" INTEGER NOT NULL, "fingerprint" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'preparing', "grant_id" TEXT, "reservation_id" TEXT,
  "reservation_request" JSONB, "provider_call_sid" TEXT, "provider_status" TEXT,
  "last_provider_sequence" INTEGER NOT NULL DEFAULT -1,
  "billing_state" TEXT NOT NULL DEFAULT 'unreserved', "grant_revoked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "phone_call_transfers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "phone_call_transfers_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "phone_calls"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "phone_call_transfers_call_id_key" ON "phone_call_transfers"("call_id");
CREATE UNIQUE INDEX "phone_call_transfers_reservation_id_key" ON "phone_call_transfers"("reservation_id");
CREATE UNIQUE INDEX "phone_call_transfers_provider_call_sid_key" ON "phone_call_transfers"("provider_call_sid");
CREATE INDEX "phone_call_transfers_billing_state_updated_at_idx" ON "phone_call_transfers"("billing_state", "updated_at");

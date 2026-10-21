CREATE TABLE "phone_calls" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "allocation_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "binding_revision" INTEGER NOT NULL,
  "account_sid" TEXT NOT NULL,
  "provider_call_sid" TEXT,
  "idempotency_key" UUID,
  "direction" TEXT NOT NULL,
  "from_number" TEXT NOT NULL,
  "to_number" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "last_provider_sequence" INTEGER NOT NULL DEFAULT -1,
  "model_provider" TEXT,
  "model_id" TEXT,
  "voice_id" TEXT,
  "billing_reservation_id" TEXT,
  "billing_state" TEXT NOT NULL DEFAULT 'unreserved',
  "stream_nonce_hash" TEXT,
  "stream_expires_at" TIMESTAMP(3),
  "stream_claimed_at" TIMESTAMP(3),
  "stream_sid" TEXT,
  "answered_at" TIMESTAMP(3),
  "ended_at" TIMESTAMP(3),
  "summary" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "phone_calls_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "phone_calls_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "phone_calls_team_id_fkey" FOREIGN KEY ("team_id")
    REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "phone_calls_allocation_id_fkey" FOREIGN KEY ("allocation_id")
    REFERENCES "sms_allocations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "phone_calls_agent_id_fkey" FOREIGN KEY ("agent_id")
    REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "phone_calls_provider_call_sid_key" ON "phone_calls"("provider_call_sid");
CREATE UNIQUE INDEX "phone_calls_idempotency_key_key" ON "phone_calls"("idempotency_key");
CREATE UNIQUE INDEX "phone_calls_stream_sid_key" ON "phone_calls"("stream_sid");
CREATE INDEX "phone_calls_team_id_created_at_idx" ON "phone_calls"("team_id", "created_at");
CREATE INDEX "phone_calls_organization_id_status_idx" ON "phone_calls"("organization_id", "status");

CREATE TABLE "phone_call_events" (
  "id" UUID NOT NULL,
  "call_id" UUID NOT NULL,
  "sequence_number" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "error_code" TEXT,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "phone_call_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "phone_call_events_call_id_fkey" FOREIGN KEY ("call_id")
    REFERENCES "phone_calls"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "phone_call_events_call_id_sequence_number_key"
  ON "phone_call_events"("call_id", "sequence_number");
CREATE INDEX "phone_call_events_call_id_received_at_idx"
  ON "phone_call_events"("call_id", "received_at");

ALTER TABLE "sms_numbers"
  ADD COLUMN IF NOT EXISTS "voice_capable" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "voice_capability_checked_at" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "phone_voice_bindings" (
  "id" UUID NOT NULL,
  "allocation_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "inbound_enabled" BOOLEAN NOT NULL DEFAULT false,
  "outbound_enabled" BOOLEAN NOT NULL DEFAULT false,
  "transfer_number" TEXT,
  "provider_verified_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "phone_voice_bindings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "phone_voice_bindings_allocation_id_fkey"
    FOREIGN KEY ("allocation_id") REFERENCES "sms_allocations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "phone_voice_bindings_agent_id_fkey"
    FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "phone_voice_bindings_allocation_id_key"
  ON "phone_voice_bindings"("allocation_id");
CREATE INDEX IF NOT EXISTS "phone_voice_bindings_agent_id_idx"
  ON "phone_voice_bindings"("agent_id");

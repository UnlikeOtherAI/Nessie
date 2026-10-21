CREATE TABLE "agent_telephone_voice" (
    "agent_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "agent_telephone_voice_pkey" PRIMARY KEY ("agent_id")
);

ALTER TABLE "agent_telephone_voice" ADD CONSTRAINT "agent_telephone_voice_agent_id_fkey"
    FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

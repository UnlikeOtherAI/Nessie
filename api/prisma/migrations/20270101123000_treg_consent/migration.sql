ALTER TABLE "agent_cards" ADD COLUMN "treg_consent_key" TEXT,
    ADD COLUMN "treg_session_key" TEXT;
CREATE INDEX "agent_cards_treg_consent_key_status_idx" ON "agent_cards" ("treg_consent_key", "status");

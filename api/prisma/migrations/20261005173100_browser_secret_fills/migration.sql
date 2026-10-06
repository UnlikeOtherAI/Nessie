-- Secure entry into a page: a password a person typed on a card, sealed until
-- the worker enters it into one password field on the origin the card named.
-- Design: docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md

CREATE TABLE "browser_secret_fills" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "agent_browser_id" UUID NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "origin" TEXT NOT NULL,
    "sealed_value" BYTEA NOT NULL,
    "key_version" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed_at" TIMESTAMP(3),
    "consumed_session_id" UUID,
    "consumed_loader_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "browser_secret_fills_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "browser_secret_fills_card_id_key" ON "browser_secret_fills"("card_id");
CREATE INDEX "browser_secret_fills_consumed_session_id_idx" ON "browser_secret_fills"("consumed_session_id");
CREATE INDEX "browser_secret_fills_expires_at_idx" ON "browser_secret_fills"("expires_at");

-- The card owns the entry: whatever removes the card (its organisation, its
-- conversation, its agent) removes the sealed value with it.
ALTER TABLE "browser_secret_fills" ADD CONSTRAINT "browser_secret_fills_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "agent_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

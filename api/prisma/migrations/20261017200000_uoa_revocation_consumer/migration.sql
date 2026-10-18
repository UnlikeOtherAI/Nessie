-- Delivery receipts and recovery checkpoints contain no directory or profile authority.
CREATE TABLE "uoa_revocation_receipts" (
  "client_domain" TEXT NOT NULL, "event_id" TEXT NOT NULL, "event_hash" TEXT NOT NULL,
  "event" JSONB NOT NULL, "cursor" UUID, "applied_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("client_domain", "event_id")
);
CREATE INDEX "uoa_revocation_receipts_client_domain_applied_at_created_at_idx"
  ON "uoa_revocation_receipts" ("client_domain", "applied_at", "created_at");
CREATE TABLE "uoa_revocation_feed_states" (
  "client_domain" TEXT PRIMARY KEY, "cursor" TEXT, "reconciliation_cursor" UUID,
  "reconciliation_started" TIMESTAMP(3), "checkpoint_cursor" TEXT,
  "last_success_at" TIMESTAMP(3), "updated_at" TIMESTAMP(3) NOT NULL
);

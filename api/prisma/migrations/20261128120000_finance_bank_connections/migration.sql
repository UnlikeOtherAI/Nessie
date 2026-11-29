-- A bank consent belongs to one cash book. Only the signed initiator may finish it.
CREATE TABLE "finance_bank_connections" (
  "id" UUID PRIMARY KEY,
  "book_id" UUID NOT NULL REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT,
  "actor_id" UUID NOT NULL,
  "environment" TEXT NOT NULL CHECK ("environment" IN ('sandbox', 'production')),
  "status" TEXT NOT NULL CHECK ("status" IN ('pending', 'exchanging', 'connected', 'disconnecting', 'disconnected')),
  "credential" TEXT,
  "institution" TEXT,
  "snapshot" JSONB,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "refreshed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "finance_bank_connection_custody" CHECK (
    ("status" = 'disconnected' AND "credential" IS NULL AND "snapshot" IS NULL)
    OR ("status" <> 'disconnected' AND "credential" IS NOT NULL)
  )
);
CREATE INDEX "finance_bank_connections_book_idx" ON "finance_bank_connections"("book_id", "created_at" DESC);

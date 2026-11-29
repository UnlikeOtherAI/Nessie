ALTER TABLE "finance_bank_connections" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'plaid'
  CHECK ("provider" IN ('plaid', 'saltedge'));

-- Remote customer identity is private to the provider installation and the original person.
CREATE TABLE "finance_bank_provider_customers" (
  "provider_scope" VARCHAR(100) NOT NULL,
  "user_id" UUID NOT NULL,
  "customer_id" VARCHAR(100) NOT NULL,
  PRIMARY KEY ("provider_scope", "user_id"),
  CONSTRAINT "finance_bank_customers_remote_key" UNIQUE ("provider_scope", "customer_id")
);

ALTER TABLE "finance_bank_connections"
  DROP CONSTRAINT "finance_bank_connections_provider_check",
  ADD CONSTRAINT "finance_bank_connections_provider_check" CHECK ("provider" IN ('plaid', 'saltedge', 'finapi'));

-- Only providers that require a technical API user store a sealed credential.
ALTER TABLE "finance_bank_provider_customers" ADD COLUMN "credential" TEXT;

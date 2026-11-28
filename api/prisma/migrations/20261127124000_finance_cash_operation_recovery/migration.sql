ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_cash_recovery';

ALTER TABLE "finance_cash_mutations" ADD COLUMN "recovery_ref" JSONB;

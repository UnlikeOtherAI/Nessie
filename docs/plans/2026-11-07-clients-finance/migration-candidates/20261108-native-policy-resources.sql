-- UNAPPLIED / UNVERIFIED policy enum candidate. No grants or defaults.
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_issuer';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_invoice';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_credit';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_settlement';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_forecast';

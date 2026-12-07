ALTER TABLE "finance_cash_receipts"
  ADD COLUMN "merchant" TEXT,
  ADD COLUMN "vat_amount" DECIMAL(21,3),
  ADD CONSTRAINT "finance_cash_receipts_vat_range" CHECK ("vat_amount" >= 0 AND "vat_amount" <= "amount");

ALTER TABLE "finance_payable_adjustments"
  DROP CONSTRAINT "finance_payable_adjustments_check",
  ALTER COLUMN "kind" TYPE VARCHAR(15),
  ADD COLUMN "reverses_credit_id" UUID,
  ADD CONSTRAINT "finance_payable_adjustments_correction_check" CHECK (
    ("kind" IN ('credit', 'void') AND "entry_id" IS NULL AND "reverses_credit_id" IS NULL)
    OR ("kind" IN ('payment', 'reversal') AND "entry_id" IS NOT NULL AND "reverses_credit_id" IS NULL)
    OR ("kind" = 'credit_reversal' AND "entry_id" IS NULL AND "reverses_credit_id" IS NOT NULL
      AND "reverses_credit_id" <> "id")
  );

CREATE UNIQUE INDEX "finance_payable_adjustments_book_id_bill_id_id_key"
  ON "finance_payable_adjustments"("book_id", "bill_id", "id");
CREATE UNIQUE INDEX "finance_payable_adjustments_credit_reversal_key"
  ON "finance_payable_adjustments"("book_id", "bill_id", "reverses_credit_id");
CREATE UNIQUE INDEX "finance_payable_adjustments_one_void"
  ON "finance_payable_adjustments"("book_id", "bill_id") WHERE "kind" = 'void';

DROP INDEX "finance_payable_adjustments_book_id_bill_id_kind_reference_key";
CREATE UNIQUE INDEX "finance_payable_adjustments_book_id_bill_id_kind_reference_key"
  ON "finance_payable_adjustments"("book_id", "bill_id", "kind", "reference")
  WHERE "kind" IN ('credit', 'payment', 'reversal');

ALTER TABLE "finance_payable_adjustments"
  ADD CONSTRAINT "finance_payable_adjustments_reverses_credit_fkey"
  FOREIGN KEY ("book_id", "bill_id", "reverses_credit_id")
  REFERENCES "finance_payable_adjustments"("book_id", "bill_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

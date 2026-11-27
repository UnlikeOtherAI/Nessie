BEGIN;

ALTER TABLE "finance_payable_adjustments"
  ADD COLUMN "existing_entry_id" UUID,
  ADD COLUMN "reverses_allocation_id" UUID,
  DROP CONSTRAINT "finance_payable_adjustments_correction_check",
  ADD CONSTRAINT "finance_payable_adjustments_allocated_entry_fkey"
    FOREIGN KEY ("book_id", "existing_entry_id") REFERENCES "finance_cash_entries"("book_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "finance_payable_adjustments_allocation_reversal_fkey"
    FOREIGN KEY ("book_id", "bill_id", "reverses_allocation_id")
    REFERENCES "finance_payable_adjustments"("book_id", "bill_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "finance_payable_adjustments_correction_check" CHECK (
    ("kind" IN ('credit', 'void') AND "entry_id" IS NULL AND "reverses_credit_id" IS NULL
      AND "existing_entry_id" IS NULL AND "reverses_allocation_id" IS NULL)
    OR ("kind" = 'payment' AND ("entry_id" IS NULL) <> ("existing_entry_id" IS NULL)
      AND "reverses_credit_id" IS NULL AND "reverses_allocation_id" IS NULL)
    OR ("kind" = 'reversal' AND ("entry_id" IS NULL) <> ("reverses_allocation_id" IS NULL)
      AND "reverses_credit_id" IS NULL AND "existing_entry_id" IS NULL
      AND ("reverses_allocation_id" IS NULL OR "reverses_allocation_id" <> "id"))
    OR ("kind" = 'credit_reversal' AND "entry_id" IS NULL AND "reverses_credit_id" IS NOT NULL
      AND "reverses_credit_id" <> "id" AND "existing_entry_id" IS NULL AND "reverses_allocation_id" IS NULL)
  );

CREATE UNIQUE INDEX "finance_payable_adjustments_allocation_source_key"
  ON "finance_payable_adjustments"("book_id", "bill_id", "id", "existing_entry_id");
CREATE UNIQUE INDEX "finance_payable_adjustments_allocation_reversal_key"
  ON "finance_payable_adjustments"("book_id", "bill_id", "reverses_allocation_id");

CREATE TABLE "finance_payable_allocations" (
  "book_id" UUID NOT NULL,
  "entry_id" UUID NOT NULL,
  "bill_id" UUID NOT NULL,
  "adjustment_id" UUID NOT NULL,
  PRIMARY KEY ("book_id", "entry_id"),
  CONSTRAINT "finance_payable_allocations_entry_fkey"
    FOREIGN KEY ("book_id", "entry_id") REFERENCES "finance_cash_entries"("book_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "finance_payable_allocations_adjustment_fkey"
    FOREIGN KEY ("book_id", "bill_id", "adjustment_id", "entry_id")
    REFERENCES "finance_payable_adjustments"("book_id", "bill_id", "id", "existing_entry_id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "finance_payable_allocations_adjustment_key"
  ON "finance_payable_allocations"("book_id", "bill_id", "adjustment_id", "entry_id");

COMMIT;

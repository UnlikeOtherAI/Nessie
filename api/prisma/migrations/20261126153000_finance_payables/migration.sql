CREATE TABLE "finance_payable_bills" (
  "id" UUID PRIMARY KEY,
  "book_id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "source_receipt_id" UUID,
  "reference" VARCHAR(240) NOT NULL,
  "issued_on" DATE NOT NULL,
  "due_on" DATE NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "amount" DECIMAL(21,3) NOT NULL CHECK ("amount" > 0),
  "revision" INTEGER NOT NULL DEFAULT 1,
  CHECK ("due_on" >= "issued_on"),
  CONSTRAINT "finance_payable_bills_book_id_supplier_id_fkey" FOREIGN KEY ("book_id", "supplier_id")
    REFERENCES "finance_cash_suppliers"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "finance_payable_bills_book_id_source_receipt_id_fkey" FOREIGN KEY ("book_id", "source_receipt_id")
    REFERENCES "finance_cash_receipts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "finance_payable_bills_book_id_id_key" ON "finance_payable_bills"("book_id", "id");
CREATE UNIQUE INDEX "finance_payable_bills_book_id_supplier_id_reference_key" ON "finance_payable_bills"("book_id", "supplier_id", "reference");
CREATE UNIQUE INDEX "finance_payable_bills_book_id_source_receipt_id_key" ON "finance_payable_bills"("book_id", "source_receipt_id");
CREATE INDEX "finance_payable_bills_book_id_supplier_id_due_on_id_idx" ON "finance_payable_bills"("book_id", "supplier_id", "due_on", "id");

CREATE TABLE "finance_payable_adjustments" (
  "id" UUID PRIMARY KEY,
  "book_id" UUID NOT NULL,
  "bill_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "kind" VARCHAR(10) NOT NULL,
  "reference" VARCHAR(240) NOT NULL,
  "recorded_on" DATE NOT NULL,
  "amount" DECIMAL(21,3) NOT NULL CHECK ("amount" > 0),
  "entry_id" UUID,
  CHECK (("kind" = 'credit' AND "entry_id" IS NULL) OR ("kind" IN ('payment', 'reversal') AND "entry_id" IS NOT NULL)),
  CONSTRAINT "finance_payable_adjustments_book_id_bill_id_fkey" FOREIGN KEY ("book_id", "bill_id")
    REFERENCES "finance_payable_bills"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "finance_payable_adjustments_book_id_entry_id_fkey" FOREIGN KEY ("book_id", "entry_id")
    REFERENCES "finance_cash_entries"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "finance_payable_adjustments_book_id_entry_id_key" ON "finance_payable_adjustments"("book_id", "entry_id");
CREATE UNIQUE INDEX "finance_payable_adjustments_book_id_bill_id_kind_reference_key" ON "finance_payable_adjustments"("book_id", "bill_id", "kind", "reference");
CREATE UNIQUE INDEX "finance_payable_adjustments_book_id_bill_id_revision_key" ON "finance_payable_adjustments"("book_id", "bill_id", "revision");

CREATE UNIQUE INDEX "finance_cash_labels_book_id_id_key" ON "finance_cash_labels"("book_id", "id");

CREATE TABLE "finance_cash_templates" (
  "id" UUID PRIMARY KEY,
  "book_id" UUID NOT NULL REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "account_id" UUID NOT NULL,
  "destination_id" UUID,
  "supplier_id" UUID,
  "category_id" UUID,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "amount" DECIMAL(21,3),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "archived" BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT "finance_cash_templates_book_id_account_id_fkey"
    FOREIGN KEY ("book_id", "account_id") REFERENCES "finance_cash_accounts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "finance_cash_templates_destination_fkey"
    FOREIGN KEY ("book_id", "destination_id") REFERENCES "finance_cash_accounts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "finance_cash_templates_book_id_supplier_id_fkey"
    FOREIGN KEY ("book_id", "supplier_id") REFERENCES "finance_cash_suppliers"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "finance_cash_templates_book_id_category_id_fkey"
    FOREIGN KEY ("book_id", "category_id") REFERENCES "finance_cash_labels"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "finance_cash_templates_kind_check" CHECK (
    ("kind" = 'transfer' AND "destination_id" IS NOT NULL AND "destination_id" <> "account_id"
      AND "supplier_id" IS NULL AND "category_id" IS NULL AND ("amount" IS NULL OR "amount" > 0))
    OR ("kind" IN ('income', 'expense') AND "destination_id" IS NULL
      AND ("amount" IS NULL OR ("kind" = 'income' AND "amount" > 0) OR ("kind" = 'expense' AND "amount" < 0)))
  )
);
CREATE INDEX "finance_cash_templates_book_id_archived_name_id_idx"
  ON "finance_cash_templates"("book_id", "archived", "name", "id");

ALTER TABLE "finance_cash_schedules" ADD COLUMN "destination_id" UUID,
  ADD COLUMN "received_amount" DECIMAL(21,3), ADD COLUMN "fee_amount" DECIMAL(21,3),
  ADD CONSTRAINT "finance_cash_schedules_destination_fkey"
    FOREIGN KEY ("book_id", "destination_id") REFERENCES "finance_cash_accounts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "finance_cash_schedules_transfer_check" CHECK (
    ("destination_id" IS NULL AND "received_amount" IS NULL AND "fee_amount" IS NULL)
    OR ("destination_id" IS NOT NULL AND "destination_id" <> "account_id" AND "amount" > 0
      AND ("received_amount" IS NULL OR "received_amount" > 0) AND ("fee_amount" IS NULL OR "fee_amount" > 0))
  );

ALTER TABLE "finance_cash_entries" ADD COLUMN "transfer_fee_for_id" UUID,
  ADD CONSTRAINT "finance_cash_entries_transfer_fee_fkey"
    FOREIGN KEY ("book_id", "transfer_fee_for_id") REFERENCES "finance_cash_entries"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "finance_cash_entries_transfer_fee_check" CHECK ("transfer_fee_for_id" IS NULL OR
    ("transfer_key" IS NULL AND "transfer_fee_for_id" <> "id"));
CREATE UNIQUE INDEX "finance_cash_entries_book_fee_key" ON "finance_cash_entries"("book_id", "transfer_fee_for_id");

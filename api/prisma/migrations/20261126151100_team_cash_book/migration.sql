BEGIN;
-- AlterEnum
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_cash';

-- CreateTable
CREATE TABLE "finance_cash_books" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "currency" VARCHAR(3),

    CONSTRAINT "finance_cash_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_cash_mutations" (
    "book_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "input_hash" TEXT NOT NULL,
    "result_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finance_cash_mutations_pkey" PRIMARY KEY ("book_id","key")
);

-- CreateTable
CREATE TABLE "finance_cash_accounts" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "opened_on" DATE NOT NULL,
    "opening" DECIMAL(21,3) NOT NULL,

    CONSTRAINT "finance_cash_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_cash_suppliers" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "reference" TEXT NOT NULL,

    CONSTRAINT "finance_cash_suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_cash_receipts" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "supplier_id" UUID,
    "label" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "amount" DECIMAL(21,3) NOT NULL,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "original" BYTEA NOT NULL,

    CONSTRAINT "finance_cash_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_cash_entries" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "supplier_id" UUID,
    "receipt_id" UUID,
    "schedule_id" UUID,
    "transfer_key" UUID,
    "booked_on" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(21,3) NOT NULL,

    CONSTRAINT "finance_cash_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_cash_statement_lines" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "booked_on" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(21,3) NOT NULL,
    "entry_id" UUID,

    CONSTRAINT "finance_cash_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_cash_schedules" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(21,3) NOT NULL,
    "starts_on" DATE NOT NULL,
    "next_on" DATE,
    "ends_on" DATE,
    "remaining" INTEGER,
    "interval" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,

    CONSTRAINT "finance_cash_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_books_organization_id_team_id_key" ON "finance_cash_books"("organization_id", "team_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_accounts_book_id_id_key" ON "finance_cash_accounts"("book_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_suppliers_book_id_id_key" ON "finance_cash_suppliers"("book_id", "id");

-- CreateIndex
CREATE INDEX "finance_cash_receipts_book_id_issued_on_id_idx" ON "finance_cash_receipts"("book_id", "issued_on", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_receipts_book_id_id_key" ON "finance_cash_receipts"("book_id", "id");

-- CreateIndex
CREATE INDEX "finance_cash_entries_book_id_booked_on_id_idx" ON "finance_cash_entries"("book_id", "booked_on", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_entries_account_id_id_key" ON "finance_cash_entries"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_entries_book_id_receipt_id_key" ON "finance_cash_entries"("book_id", "receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_entries_schedule_id_booked_on_key" ON "finance_cash_entries"("schedule_id", "booked_on");

-- CreateIndex
CREATE INDEX "finance_cash_statement_lines_book_id_booked_on_id_idx" ON "finance_cash_statement_lines"("book_id", "booked_on", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_statement_lines_account_id_external_id_key" ON "finance_cash_statement_lines"("account_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_statement_lines_account_id_entry_id_key" ON "finance_cash_statement_lines"("account_id", "entry_id");

-- CreateIndex
CREATE INDEX "finance_cash_schedules_book_id_next_on_id_idx" ON "finance_cash_schedules"("book_id", "next_on", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_cash_schedules_account_id_id_key" ON "finance_cash_schedules"("account_id", "id");

-- AddForeignKey
ALTER TABLE "finance_cash_books" ADD CONSTRAINT "finance_cash_books_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_books" ADD CONSTRAINT "finance_cash_books_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_mutations" ADD CONSTRAINT "finance_cash_mutations_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_accounts" ADD CONSTRAINT "finance_cash_accounts_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_suppliers" ADD CONSTRAINT "finance_cash_suppliers_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_receipts" ADD CONSTRAINT "finance_cash_receipts_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_receipts" ADD CONSTRAINT "finance_cash_receipts_book_id_supplier_id_fkey" FOREIGN KEY ("book_id", "supplier_id") REFERENCES "finance_cash_suppliers"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_entries" ADD CONSTRAINT "finance_cash_entries_book_id_account_id_fkey" FOREIGN KEY ("book_id", "account_id") REFERENCES "finance_cash_accounts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_entries" ADD CONSTRAINT "finance_cash_entries_book_id_supplier_id_fkey" FOREIGN KEY ("book_id", "supplier_id") REFERENCES "finance_cash_suppliers"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_entries" ADD CONSTRAINT "finance_cash_entries_book_id_receipt_id_fkey" FOREIGN KEY ("book_id", "receipt_id") REFERENCES "finance_cash_receipts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_entries" ADD CONSTRAINT "finance_cash_entries_account_id_schedule_id_fkey" FOREIGN KEY ("account_id", "schedule_id") REFERENCES "finance_cash_schedules"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_statement_lines" ADD CONSTRAINT "finance_cash_statement_lines_book_id_account_id_fkey" FOREIGN KEY ("book_id", "account_id") REFERENCES "finance_cash_accounts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_statement_lines" ADD CONSTRAINT "finance_cash_statement_lines_account_id_entry_id_fkey" FOREIGN KEY ("account_id", "entry_id") REFERENCES "finance_cash_entries"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_cash_schedules" ADD CONSTRAINT "finance_cash_schedules_book_id_account_id_fkey" FOREIGN KEY ("book_id", "account_id") REFERENCES "finance_cash_accounts"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only currencies with supported minor-unit precision can back a cash account or receipt.
ALTER TABLE finance_cash_accounts ADD CHECK (currency IN ('GBP','EUR','USD','CZK','JPY','KWD')),
  ADD CHECK (opening = round(opening, CASE currency WHEN 'JPY' THEN 0 WHEN 'KWD' THEN 3 ELSE 2 END));
ALTER TABLE finance_cash_receipts ADD CHECK (amount > 0 AND currency IN ('GBP','EUR','USD','CZK','JPY','KWD')),
  ADD CHECK (amount = round(amount, CASE currency WHEN 'JPY' THEN 0 WHEN 'KWD' THEN 3 ELSE 2 END)),
  ADD CHECK (octet_length(original) BETWEEN 1 AND 5242880);
ALTER TABLE finance_cash_entries ADD CHECK (amount <> 0);
ALTER TABLE finance_cash_statement_lines ADD CHECK (amount <> 0);
ALTER TABLE finance_cash_schedules ADD CHECK (amount <> 0 AND interval BETWEEN 1 AND 365
  AND unit IN ('day','week','month','year') AND (remaining IS NULL OR remaining >= 0)
  AND (ends_on IS NULL OR ends_on >= starts_on));
ALTER TABLE finance_cash_books ADD CHECK (currency IS NULL OR currency IN ('GBP','EUR','USD','CZK','JPY','KWD'));

-- Policy writers and financial commits must acquire the same lock even for a newly inserted deny.
CREATE OR REPLACE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN resource IN ('finance_issuer','finance_invoice','finance_credit',
    'finance_settlement','finance_forecast','finance_cash')
    THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;
COMMIT;

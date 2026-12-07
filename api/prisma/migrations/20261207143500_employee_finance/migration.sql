CREATE TABLE "finance_employee_receipts" (
  "id" UUID PRIMARY KEY, "book_id" UUID NOT NULL REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "uoa_subject" TEXT NOT NULL, "request_key" UUID NOT NULL, "request_hash" VARCHAR(64) NOT NULL,
  "facts" JSONB NOT NULL, "state" TEXT NOT NULL DEFAULT 'sent', "revision" INTEGER NOT NULL DEFAULT 1,
  "reason" TEXT, "reviewer_id" UUID, "reviewed_at" TIMESTAMPTZ(3), "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "filename" TEXT NOT NULL, "mime" TEXT NOT NULL, "original_sha256" VARCHAR(64) NOT NULL, "stored_sha256" VARCHAR(71) NOT NULL,
  "original_attachment_id" UUID NOT NULL REFERENCES "attachments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "receipt_id" UUID,
  FOREIGN KEY ("book_id", "receipt_id") REFERENCES "finance_cash_receipts"("book_id","id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CHECK ("revision" > 0 AND "state" IN ('sent', 'returned', 'accepted') AND (("state" = 'accepted') = ("receipt_id" IS NOT NULL))
    AND (("state" = 'returned') = ("reason" IS NOT NULL)))
);
CREATE UNIQUE INDEX "employee_receipt_request_key" ON "finance_employee_receipts"("book_id", "uoa_subject", "request_key");
CREATE UNIQUE INDEX "employee_receipt_own_original" ON "finance_employee_receipts"("book_id", "uoa_subject", "original_sha256");
CREATE UNIQUE INDEX "finance_employee_receipts_original_attachment_id_key" ON "finance_employee_receipts"("original_attachment_id");
CREATE UNIQUE INDEX "finance_employee_receipts_book_id_receipt_id_key" ON "finance_employee_receipts"("book_id","receipt_id");
CREATE INDEX "finance_employee_receipts_book_id_state_submitted_at_idx" ON "finance_employee_receipts"("book_id","state","submitted_at");
CREATE TABLE "finance_payslip_verifications" (
  "session_id" TEXT PRIMARY KEY, "scope_hash" VARCHAR(64) NOT NULL, "expires_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "finance_payslip_verifications_expires_at_idx" ON "finance_payslip_verifications"("expires_at");

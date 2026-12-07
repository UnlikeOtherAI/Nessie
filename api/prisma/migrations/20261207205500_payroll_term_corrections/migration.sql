ALTER TABLE "payroll_terms"
  ADD COLUMN "superseded_at" TIMESTAMPTZ(3),
  ADD COLUMN "replaces_term_id" UUID,
  ADD COLUMN "affected_period_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "reason" VARCHAR(250),
  ADD CONSTRAINT "payroll_terms_replacement_fkey"
    FOREIGN KEY ("book_id", "employee_id", "replaces_term_id")
    REFERENCES "payroll_terms"("book_id", "employee_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

DROP INDEX "payroll_terms_book_id_employee_id_effective_on_key";
CREATE INDEX "payroll_terms_book_id_employee_id_effective_on_idx"
  ON "payroll_terms"("book_id", "employee_id", "effective_on");
CREATE UNIQUE INDEX "payroll_terms_active_effective_date_key"
  ON "payroll_terms"("book_id", "employee_id", "effective_on")
  WHERE "superseded_at" IS NULL;

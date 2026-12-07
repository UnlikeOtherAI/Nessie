BEGIN;
-- AlterEnum
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_payroll_people';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_payroll_run';

-- CreateTable
CREATE TABLE "payroll_books" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,

    CONSTRAINT "payroll_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_employees" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "employee_number" VARCHAR(64) NOT NULL,
    "uoa_subject" VARCHAR(160),

    CONSTRAINT "payroll_employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_terms" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "effective_on" DATE NOT NULL,
    "job_title" TEXT NOT NULL,
    "country" CHAR(2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "frequency" TEXT NOT NULL,
    "base_pay" DECIMAL(21,3) NOT NULL,

    CONSTRAINT "payroll_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_periods" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "start_on" DATE NOT NULL,
    "end_on" DATE NOT NULL,
    "pay_on" DATE NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "corrects_period_id" UUID,
    "reason" TEXT,

    CONSTRAINT "payroll_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_entries" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "lines" JSONB NOT NULL,
    "source_reference" TEXT NOT NULL,
    "gross" DECIMAL(21,3) NOT NULL,
    "net" DECIMAL(21,3) NOT NULL,
    "employer_liability" DECIMAL(21,3) NOT NULL,
    "source" JSONB NOT NULL,
    "slip_digest" CHAR(64),

    CONSTRAINT "payroll_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_mutations" (
    "book_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "input_hash" CHAR(64) NOT NULL,
    "result_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "command" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_mutations_pkey" PRIMARY KEY ("book_id","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_books_organization_id_team_id_key" ON "payroll_books"("organization_id", "team_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_employees_book_id_id_key" ON "payroll_employees"("book_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_employees_book_id_employee_number_key" ON "payroll_employees"("book_id", "employee_number");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_terms_book_id_employee_id_effective_on_key" ON "payroll_terms"("book_id", "employee_id", "effective_on");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_terms_book_id_employee_id_id_key" ON "payroll_terms"("book_id", "employee_id", "id");

-- CreateIndex
CREATE INDEX "payroll_periods_book_id_end_on_idx" ON "payroll_periods"("book_id", "end_on");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_periods_book_id_id_key" ON "payroll_periods"("book_id", "id");

-- CreateIndex
CREATE INDEX "payroll_entries_book_id_employee_id_idx" ON "payroll_entries"("book_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_entries_book_id_period_id_employee_id_key" ON "payroll_entries"("book_id", "period_id", "employee_id");

-- AddForeignKey
ALTER TABLE "payroll_books" ADD CONSTRAINT "payroll_books_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_books" ADD CONSTRAINT "payroll_books_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_employees" ADD CONSTRAINT "payroll_employees_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "payroll_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_terms" ADD CONSTRAINT "payroll_terms_book_id_employee_id_fkey" FOREIGN KEY ("book_id", "employee_id") REFERENCES "payroll_employees"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "payroll_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_book_id_corrects_period_id_fkey" FOREIGN KEY ("book_id", "corrects_period_id") REFERENCES "payroll_periods"("book_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_book_id_period_id_fkey" FOREIGN KEY ("book_id", "period_id") REFERENCES "payroll_periods"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_book_id_employee_id_term_id_fkey" FOREIGN KEY ("book_id", "employee_id", "term_id") REFERENCES "payroll_terms"("book_id", "employee_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_mutations" ADD CONSTRAINT "payroll_mutations_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "payroll_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN resource = 'finance_books' AND verb IN ('view', 'admin')
      THEN hashtextextended('finance-native-policy:' || org_id::text || ':finance_books', 0)
    WHEN resource IN ('finance_draft','finance_issuer','finance_invoice','finance_credit',
      'finance_settlement','finance_forecast','finance_cash','finance_payroll_people','finance_payroll_run')
      THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;

CREATE INDEX payroll_employees_book_id_uoa_subject_idx ON payroll_employees(book_id, uoa_subject);
CREATE UNIQUE INDEX payroll_period_regular_dates ON payroll_periods(book_id, currency, start_on, end_on)
  WHERE corrects_period_id IS NULL;
CREATE UNIQUE INDEX payroll_open_correction ON payroll_periods(book_id, corrects_period_id)
  WHERE corrects_period_id IS NOT NULL AND status <> 'finalized';
ALTER TABLE payroll_periods ADD CHECK (start_on <= end_on AND status IN ('draft','approved','finalized')
  AND version > 0 AND ((corrects_period_id IS NULL) = (reason IS NULL)));
ALTER TABLE payroll_terms ADD CHECK (base_pay >= 0 AND frequency IN ('weekly','monthly'));

CREATE FUNCTION payroll_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Payroll history is immutable';
END $$;
CREATE TRIGGER payroll_terms_immutable BEFORE UPDATE OR DELETE ON payroll_terms
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE TRIGGER payroll_receipts_immutable BEFORE UPDATE OR DELETE ON payroll_mutations
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE TRIGGER payroll_employee_number_immutable BEFORE UPDATE OR DELETE ON payroll_employees
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE TRIGGER payroll_finalized_immutable BEFORE UPDATE OR DELETE ON payroll_periods
  FOR EACH ROW WHEN (OLD.status = 'finalized') EXECUTE FUNCTION payroll_history_immutable();
CREATE FUNCTION payroll_check_entry_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.period_id <> NEW.period_id OR OLD.book_id <> NEW.book_id
    OR OLD.employee_id <> NEW.employee_id OR OLD.id <> NEW.id) THEN RAISE EXCEPTION 'Payroll entry cannot move'; END IF;
  SELECT status INTO STRICT parent_status FROM payroll_periods
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.period_id ELSE NEW.period_id END FOR SHARE;
  IF parent_status = 'draft' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW.slip_digest IS NULL THEN RETURN NEW; END IF;
  ELSIF parent_status = 'approved' AND TG_OP = 'UPDATE' THEN
    IF OLD.slip_digest IS NULL AND NEW.slip_digest IS NOT NULL AND
      (to_jsonb(OLD) - 'slip_digest') = (to_jsonb(NEW) - 'slip_digest') THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Payroll entry is sealed';
END $$;
CREATE TRIGGER payroll_entry_write BEFORE INSERT OR UPDATE OR DELETE ON payroll_entries
  FOR EACH ROW EXECUTE FUNCTION payroll_check_entry_write();
COMMIT;

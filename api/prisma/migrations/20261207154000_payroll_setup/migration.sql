BEGIN;
-- AlterEnum
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_payroll_setup';

-- AlterTable
ALTER TABLE "payroll_employees" ADD COLUMN     "employer_id" UUID;

-- AlterTable
ALTER TABLE "payroll_terms" ADD COLUMN     "department_id" UUID;

-- AlterTable
ALTER TABLE "payroll_periods" ADD COLUMN     "employer_id" UUID,
ADD COLUMN     "second_approver" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "payroll_employers" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "country" CHAR(2) NOT NULL,

    CONSTRAINT "payroll_employers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_employer_versions" (
    "employer_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "effective_on" DATE NOT NULL,
    "details" JSONB NOT NULL,

    CONSTRAINT "payroll_employer_versions_pkey" PRIMARY KEY ("employer_id","revision")
);

-- CreateTable
CREATE TABLE "payroll_departments" (
    "id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "employer_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "cost_code" TEXT NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "payroll_departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_setup_versions" (
    "book_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "effective_on" DATE NOT NULL,
    "settings" JSONB NOT NULL,

    CONSTRAINT "payroll_setup_versions_pkey" PRIMARY KEY ("book_id","revision")
);

-- CreateTable
CREATE TABLE "payroll_department_approvals" (
    "period_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "group_key" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_department_approvals_pkey" PRIMARY KEY ("period_id","version","group_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_employers_book_id_id_key" ON "payroll_employers"("book_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_departments_book_id_id_key" ON "payroll_departments"("book_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_departments_employer_id_cost_code_key" ON "payroll_departments"("employer_id", "cost_code");

-- AddForeignKey
ALTER TABLE "payroll_employees" ADD CONSTRAINT "payroll_employees_book_id_employer_id_fkey" FOREIGN KEY ("book_id", "employer_id") REFERENCES "payroll_employers"("book_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_terms" ADD CONSTRAINT "payroll_terms_book_id_department_id_fkey" FOREIGN KEY ("book_id", "department_id") REFERENCES "payroll_departments"("book_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_book_id_employer_id_fkey" FOREIGN KEY ("book_id", "employer_id") REFERENCES "payroll_employers"("book_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_employers" ADD CONSTRAINT "payroll_employers_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "payroll_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_employer_versions" ADD CONSTRAINT "payroll_employer_versions_employer_id_fkey" FOREIGN KEY ("employer_id") REFERENCES "payroll_employers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_departments" ADD CONSTRAINT "payroll_departments_book_id_employer_id_fkey" FOREIGN KEY ("book_id", "employer_id") REFERENCES "payroll_employers"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_setup_versions" ADD CONSTRAINT "payroll_setup_versions_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "payroll_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_department_approvals" ADD CONSTRAINT "payroll_department_approvals_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "payroll_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Legacy records retain their original sealed evidence; new writes select a configured employer.
DROP INDEX payroll_employees_book_id_employee_number_key;
CREATE UNIQUE INDEX payroll_employees_employer_id_employee_number_key ON payroll_employees(employer_id,employee_number);
CREATE UNIQUE INDEX payroll_legacy_employee_number ON payroll_employees(book_id,employee_number) WHERE employer_id IS NULL;
DROP INDEX payroll_period_regular_dates;
CREATE UNIQUE INDEX payroll_period_regular_dates ON payroll_periods(book_id, employer_id, currency, start_on, end_on)
  WHERE corrects_period_id IS NULL AND employer_id IS NOT NULL;
CREATE TRIGGER payroll_setup_immutable BEFORE UPDATE OR DELETE ON payroll_setup_versions
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE TRIGGER payroll_employer_immutable BEFORE UPDATE OR DELETE ON payroll_employers
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE TRIGGER payroll_employer_version_immutable BEFORE UPDATE OR DELETE ON payroll_employer_versions
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE TRIGGER payroll_department_approval_immutable BEFORE UPDATE OR DELETE ON payroll_department_approvals
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
-- This row can only narrow a person's payroll access. Missing policy grants always deny.
CREATE TABLE payroll_approver_limits (
  book_id uuid NOT NULL REFERENCES payroll_books(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL, department_ids uuid[] NOT NULL, PRIMARY KEY(book_id,actor_id)
);

CREATE OR REPLACE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN resource = 'finance_books' AND verb IN ('view', 'admin')
      THEN hashtextextended('finance-native-policy:' || org_id::text || ':finance_books', 0)
    WHEN resource IN ('finance_draft','finance_issuer','finance_invoice','finance_credit',
      'finance_settlement','finance_forecast','finance_cash','finance_payroll_people','finance_payroll_run','finance_payroll_setup')
      THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;

COMMIT;

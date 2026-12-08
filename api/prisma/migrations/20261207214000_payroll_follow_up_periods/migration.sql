-- An intentionally deferred employee can be paid in a later ordinary run for the original work dates.
BEGIN;
DROP INDEX payroll_period_regular_dates;
CREATE UNIQUE INDEX payroll_period_open_dates ON payroll_periods(book_id, employer_id, currency, start_on, end_on)
  WHERE corrects_period_id IS NULL AND employer_id IS NOT NULL AND status IN ('draft', 'approved');
CREATE INDEX payroll_participation_history ON payroll_mutations(book_id, result_id)
  WHERE action IN ('participation','roster_change');
COMMIT;

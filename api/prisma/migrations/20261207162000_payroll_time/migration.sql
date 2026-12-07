BEGIN;
CREATE TABLE payroll_time_rates (
  term_id UUID PRIMARY KEY, book_id UUID NOT NULL, employee_id UUID NOT NULL, rates JSONB NOT NULL,
  FOREIGN KEY (book_id,employee_id,term_id) REFERENCES payroll_terms(book_id,employee_id,id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE payroll_time_days (
  id UUID PRIMARY KEY, book_id UUID NOT NULL, period_id UUID NOT NULL, employee_id UUID NOT NULL,
  term_id UUID NOT NULL, worked_on DATE NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0),
  hours JSONB NOT NULL, leave JSONB, state TEXT NOT NULL CHECK (state IN ('entered','confirmed','approved','void')),
  actor_id UUID NOT NULL, source JSONB NOT NULL, changed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(book_id, period_id, employee_id, worked_on, revision),
  FOREIGN KEY (book_id, period_id) REFERENCES payroll_periods(book_id,id) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (book_id,employee_id,term_id) REFERENCES payroll_terms(book_id,employee_id,id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TRIGGER payroll_time_day_history BEFORE UPDATE OR DELETE ON payroll_time_days
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE TRIGGER payroll_time_rate_history BEFORE UPDATE OR DELETE ON payroll_time_rates
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
CREATE FUNCTION payroll_time_open_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM payroll_periods WHERE id = NEW.period_id AND book_id = NEW.book_id
    AND status = 'draft' AND corrects_period_id IS NULL AND NEW.worked_on BETWEEN start_on AND end_on FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Time is outside an open pay period'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_time_check_date BEFORE INSERT ON payroll_time_days FOR EACH ROW EXECUTE FUNCTION payroll_time_open_date();
COMMIT;

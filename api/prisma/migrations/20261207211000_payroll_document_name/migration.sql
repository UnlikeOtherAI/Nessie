BEGIN;
ALTER TABLE payroll_employees ADD COLUMN payslip_name varchar(160);
ALTER TABLE payroll_employees ADD CONSTRAINT payroll_payslip_name_nonblank
  CHECK (payslip_name IS NULL OR length(trim(payslip_name)) > 0);
DROP TRIGGER payroll_employee_number_immutable ON payroll_employees;
CREATE TRIGGER payroll_employee_number_immutable BEFORE UPDATE ON payroll_employees
  FOR EACH ROW WHEN ((to_jsonb(OLD) - 'uoa_subject' - 'payslip_name')
    IS DISTINCT FROM (to_jsonb(NEW) - 'uoa_subject' - 'payslip_name'))
  EXECUTE FUNCTION payroll_history_immutable();

CREATE TABLE payroll_slip_names (
  entry_id uuid PRIMARY KEY REFERENCES payroll_entries(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  worker_name varchar(160) NOT NULL
);
-- A name declared today is never backdated onto an earlier sealed slip.
CREATE FUNCTION payroll_capture_slip_name() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO payroll_slip_names(entry_id, worker_name)
  SELECT NEW.id, p.payslip_name FROM payroll_employees p
  WHERE p.book_id = NEW.book_id AND p.id = NEW.employee_id AND p.payslip_name IS NOT NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_capture_slip_name AFTER UPDATE OF slip_digest ON payroll_entries
  FOR EACH ROW WHEN (OLD.slip_digest IS NULL AND NEW.slip_digest IS NOT NULL)
  EXECUTE FUNCTION payroll_capture_slip_name();
CREATE TRIGGER payroll_name_immutable BEFORE UPDATE OR DELETE ON payroll_slip_names
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();
COMMIT;

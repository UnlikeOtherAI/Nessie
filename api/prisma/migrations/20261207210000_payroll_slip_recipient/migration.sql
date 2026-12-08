BEGIN;
-- Serialize the initial snapshot with finalization and any employee changes.
LOCK TABLE payroll_entries, payroll_employees IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE payroll_slip_recipients (
  entry_id uuid PRIMARY KEY REFERENCES payroll_entries(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  uoa_subject varchar(160) NOT NULL
);
CREATE INDEX payroll_slip_recipients_uoa_subject_idx ON payroll_slip_recipients(uoa_subject);

-- Before this migration an employee's binding was immutable. Capture that same
-- entitlement for existing sealed entries, including the absence of any recipient.
INSERT INTO payroll_slip_recipients(entry_id, uoa_subject)
SELECT e.id, p.uoa_subject FROM payroll_entries e
JOIN payroll_employees p ON p.book_id = e.book_id AND p.id = e.employee_id
WHERE e.slip_digest IS NOT NULL AND p.uoa_subject IS NOT NULL;

CREATE FUNCTION payroll_capture_slip_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO payroll_slip_recipients(entry_id, uoa_subject)
  SELECT NEW.id, p.uoa_subject FROM payroll_employees p
  JOIN payroll_periods period ON period.book_id = p.book_id AND period.id = NEW.period_id
  WHERE p.book_id = NEW.book_id AND p.id = NEW.employee_id AND p.uoa_subject IS NOT NULL
    AND (period.corrects_period_id IS NULL OR EXISTS (
      SELECT 1 FROM payroll_entries original
      JOIN payroll_slip_recipients recipient ON recipient.entry_id = original.id
      WHERE original.book_id = NEW.book_id AND original.period_id = period.corrects_period_id
        AND original.employee_id = NEW.employee_id AND recipient.uoa_subject = p.uoa_subject));
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_capture_slip_recipient AFTER UPDATE OF slip_digest ON payroll_entries
  FOR EACH ROW WHEN (OLD.slip_digest IS NULL AND NEW.slip_digest IS NOT NULL)
  EXECUTE FUNCTION payroll_capture_slip_recipient();
CREATE TRIGGER payroll_recipient_immutable BEFORE UPDATE OR DELETE ON payroll_slip_recipients
  FOR EACH ROW EXECUTE FUNCTION payroll_history_immutable();

-- Keep the exact import-undo deletion guard and every other employee field immutable.
DROP TRIGGER payroll_employee_number_immutable ON payroll_employees;
CREATE TRIGGER payroll_employee_import_undo BEFORE DELETE ON payroll_employees
  FOR EACH ROW EXECUTE FUNCTION payroll_unused_import_row();
CREATE TRIGGER payroll_employee_number_immutable BEFORE UPDATE ON payroll_employees
  FOR EACH ROW WHEN ((to_jsonb(OLD) - 'uoa_subject') IS DISTINCT FROM (to_jsonb(NEW) - 'uoa_subject'))
  EXECUTE FUNCTION payroll_history_immutable();
COMMIT;

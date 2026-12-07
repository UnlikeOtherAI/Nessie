BEGIN;
-- Payroll history and existing people stay immutable. Only the exact rows created by
-- the identified people import can be removed; foreign keys protect every use.
CREATE FUNCTION payroll_unused_import_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1 FROM payroll_mutations m, jsonb_array_elements(m.command->'snapshots') AS s
    WHERE m.book_id = OLD.book_id AND m.action = 'importPeople'
      AND m.key::text = current_setting('nessie.payroll_undo', true)
      AND ((TG_TABLE_NAME = 'payroll_terms' AND s->>'termId' = OLD.id::text)
        OR (TG_TABLE_NAME = 'payroll_employees' AND s->>'employeeId' = OLD.id::text AND s->>'created' = 'true'))
  ) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Payroll history is immutable';
END $$;
DROP TRIGGER payroll_terms_immutable ON payroll_terms;
CREATE TRIGGER payroll_terms_immutable BEFORE UPDATE OR DELETE ON payroll_terms
  FOR EACH ROW EXECUTE FUNCTION payroll_unused_import_row();
DROP TRIGGER payroll_employee_number_immutable ON payroll_employees;
CREATE TRIGGER payroll_employee_number_immutable BEFORE UPDATE OR DELETE ON payroll_employees
  FOR EACH ROW EXECUTE FUNCTION payroll_unused_import_row();
CREATE UNIQUE INDEX payroll_import_file ON payroll_mutations(book_id, (command->>'target'), (command->>'hash'))
  WHERE action IN ('import','importPeople');
COMMIT;

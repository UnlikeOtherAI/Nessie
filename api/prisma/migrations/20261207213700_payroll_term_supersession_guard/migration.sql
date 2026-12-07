BEGIN;

CREATE FUNCTION payroll_term_supersession_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.superseded_at IS NULL AND NEW.superseded_at IS NOT NULL
    AND to_jsonb(OLD) - 'superseded_at' = to_jsonb(NEW) - 'superseded_at'
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Payroll terms are immutable except for supersession';
END $$;

CREATE FUNCTION payroll_term_supersession_has_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM payroll_terms
    WHERE book_id = NEW.book_id AND employee_id = NEW.employee_id
      AND replaces_term_id = NEW.id AND reason IS NOT NULL
  ) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'A superseded payroll term requires a replacement';
END $$;

DROP TRIGGER payroll_terms_immutable ON payroll_terms;
CREATE TRIGGER payroll_terms_immutable BEFORE DELETE ON payroll_terms
  FOR EACH ROW EXECUTE FUNCTION payroll_unused_import_row();
CREATE TRIGGER payroll_term_supersession_only BEFORE UPDATE ON payroll_terms
  FOR EACH ROW EXECUTE FUNCTION payroll_term_supersession_only();
CREATE CONSTRAINT TRIGGER payroll_term_supersession_has_replacement AFTER UPDATE ON payroll_terms
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payroll_term_supersession_has_replacement();

COMMIT;

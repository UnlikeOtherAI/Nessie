BEGIN;
-- Older books could already have duplicates. Preserve their history and permit
-- explicit repairs while preventing every new duplicate, including import writes.
CREATE FUNCTION payroll_unique_employer_subject() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.uoa_subject IS NULL OR (TG_OP = 'UPDATE' AND NEW.uoa_subject IS NOT DISTINCT FROM OLD.uoa_subject)
    THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('payroll-member:' || NEW.book_id::text || ':' ||
    coalesce(NEW.employer_id::text, '') || ':' || NEW.uoa_subject, 0));
  IF EXISTS (SELECT 1 FROM payroll_employees p WHERE p.book_id = NEW.book_id AND p.id <> NEW.id
    AND p.employer_id IS NOT DISTINCT FROM NEW.employer_id AND p.uoa_subject = NEW.uoa_subject) THEN
    RAISE EXCEPTION 'Member already linked in this employer' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_unique_employer_subject BEFORE INSERT OR UPDATE OF uoa_subject ON payroll_employees
  FOR EACH ROW EXECUTE FUNCTION payroll_unique_employer_subject();
COMMIT;

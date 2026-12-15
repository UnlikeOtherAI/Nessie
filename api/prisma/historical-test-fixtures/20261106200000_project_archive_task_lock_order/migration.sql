-- PostgreSQL runs same-kind row triggers in name order. Existing board and
-- ticket guards take projects FOR UPDATE. Run archive checks after those
-- guards so concurrent writers never upgrade a shared project lock.
DO $$
DECLARE guard record;
BEGIN
  FOR guard IN SELECT tgname, tgrelid::regclass AS relation FROM pg_trigger
    WHERE tgfoid IN ('reject_archived_project_content()'::regprocedure,
      'reject_archived_project_reference()'::regprocedure)
  LOOP
    EXECUTE format('ALTER TRIGGER %I ON %s RENAME TO z_project_archive_read_only', guard.tgname, guard.relation);
  END LOOP;
END $$;

-- Run liveness, expand step 2 (docs/plans/2026-10-12-run-liveness-and-ownership.md, D3 and D6).
--
-- - `cancel_deadline_at`: when a Stop ends the run regardless of its heartbeat
--   (I7): `cancel_requested_at` + the Stop bound (`RUN_STOP_DEADLINE_MS`,
--   35 s, `packages/db/src/run-recovery.ts`), on the database clock.
-- - `wait_kind`, `wait_ref`, `wait_expires_at`: the typed continuation a
--   suspended run waits on (D3). `wait_kind` is checked text rather than a
--   Postgres enum: a generated client decoding an enum fails on a value newer
--   than itself, so an enum would make every later kind a deploy-incompatible
--   change for the release still serving.
--
-- Deploy-compatible with the release still serving: every column is nullable
-- with no default (catalog-only, no rewrite) and unread by the previous client.
-- The checks are added NOT VALID, so adding them scans nothing under this
-- migration's ACCESS EXCLUSIVE lock; they bind every new write at once, and
-- `20261012170700_run_liveness_checks_validate` validates the existing rows
-- (all NULL) under a lock that blocks no reads or writes.
SET LOCAL lock_timeout = '5s';

ALTER TABLE runs
  ADD COLUMN cancel_deadline_at timestamptz,
  ADD COLUMN wait_kind text,
  ADD COLUMN wait_ref text,
  ADD COLUMN wait_expires_at timestamptz;

-- The registered kinds; `RUN_WAIT_KINDS` in `packages/db/src/run-recovery.ts`
-- holds the same list.
ALTER TABLE runs ADD CONSTRAINT runs_wait_kind_check CHECK (
  wait_kind IS NULL OR wait_kind IN (
    'approval', 'card', 'kelpie', 'outcome_access', 'pending_input', 'app_connection', 'generic_worker'
  )
) NOT VALID;

-- A reference or a deadline means nothing without the kind that reads it.
ALTER TABLE runs ADD CONSTRAINT runs_wait_shape_check CHECK (
  wait_kind IS NOT NULL OR (wait_ref IS NULL AND wait_expires_at IS NULL)
) NOT VALID;

-- Every Stop gets its deadline, whichever release wrote it. The API stamps
-- `cancel_deadline_at` itself once it knows the column; until then, and for the
-- previous release while it still serves, this fills it from the database clock
-- the moment `cancel_requested_at` is first set on an active run. A later Stop
-- never extends the first deadline, and an explicit deadline is kept.
-- `UPDATE OF cancel_requested_at` fires only for statements that set that
-- column, so heartbeats and status writes never reach it.
CREATE FUNCTION run_cancel_deadline() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.cancel_requested_at IS NOT NULL AND OLD.cancel_requested_at IS NULL
    AND NEW.cancel_deadline_at IS NULL
    AND NEW.status IN ('pending', 'running', 'waiting_approval', 'waiting_input') THEN
    NEW.cancel_deadline_at := now() + interval '35 seconds';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION run_cancel_deadline() FROM PUBLIC;
CREATE TRIGGER run_cancel_deadline BEFORE UPDATE OF cancel_requested_at ON runs
  FOR EACH ROW EXECUTE FUNCTION run_cancel_deadline();

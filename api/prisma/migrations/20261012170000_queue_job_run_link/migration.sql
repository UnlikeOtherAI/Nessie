-- Run liveness, expand step 1 (docs/plans/2026-10-12-run-liveness-and-ownership.md, D1 and D4).
--
-- `queue_jobs.run_id` is the typed link from a `run.execute` job to its run, so
-- recovery can ask "does this run still have a live job" through an index
-- instead of `payload->>'runId'`. `queue_jobs.defer_expires_at` is the absolute
-- deadline a deferred job carries (D4); nothing writes it yet.
--
-- Deploy-compatible with the release still serving while this runs: both
-- columns are nullable with no default (a catalog-only change, no rewrite), the
-- previous generated client never selects them, and the link is filled by a
-- BEFORE INSERT trigger rather than by the writers, so every insert the previous
-- release makes is linked too.
--
-- `lock_timeout` bounds the ACCESS EXCLUSIVE lock request: a long transaction
-- holding `queue_jobs` fails this migration quickly (the whole file rolls back
-- and the deploy can retry) instead of queueing every claim and enqueue behind
-- the request. SET LOCAL scopes it to this migration's transaction.
SET LOCAL lock_timeout = '5s';

ALTER TABLE queue_jobs
  ADD COLUMN run_id uuid,
  ADD COLUMN defer_expires_at timestamptz;

-- The link is filled for `run.execute` only. A payload whose runId is not a
-- uuid is left unlinked rather than refused: an enqueue never fails on the link.
CREATE FUNCTION queue_job_run_link() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.topic = 'run.execute' AND NEW.run_id IS NULL
    AND NEW.payload ->> 'runId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    NEW.run_id := (NEW.payload ->> 'runId')::uuid;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION queue_job_run_link() FROM PUBLIC;
CREATE TRIGGER queue_job_run_link BEFORE INSERT ON queue_jobs
  FOR EACH ROW EXECUTE FUNCTION queue_job_run_link();

-- Live rows only, in the same transaction as the trigger, so no live job is
-- ever unlinked. History rows (`done`, `dead`) are backfilled in batches
-- outside a migration; nothing that decides liveness reads them.
UPDATE queue_jobs
SET run_id = (payload ->> 'runId')::uuid
WHERE topic = 'run.execute'
  AND status IN ('pending', 'processing', 'budget_held')
  AND run_id IS NULL
  AND payload ->> 'runId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

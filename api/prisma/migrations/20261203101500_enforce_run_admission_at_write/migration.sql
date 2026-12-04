BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE independent_run_admission_receipts
  ADD COLUMN verified boolean NOT NULL DEFAULT true,
  ADD COLUMN write_permit text CHECK (write_permit IN ('queue', 'task_set_attempt'));

-- Take the cutoff while both old-writer entry points are fenced. Previously
-- committed jobs and attempts can finish under the authority they already had.
LOCK TABLE queue_jobs, task_set_attempts IN SHARE ROW EXCLUSIVE MODE;
UPDATE independent_run_admission_fence SET cutoff = clock_timestamp();

CREATE FUNCTION consume_independent_run_admission(target_id uuid, target_kind text) RETURNS boolean
LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS $$
  WITH consumed AS (
    UPDATE public.independent_run_admission_receipts SET write_permit = NULL
    WHERE run_id = target_id AND write_permit = target_kind RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM consumed);
$$;

CREATE FUNCTION enforce_queued_run_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.topic <> 'run.execute' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.topic = NEW.topic
    AND OLD.run_id IS NOT DISTINCT FROM NEW.run_id
    AND OLD.payload->>'runId' IS NOT DISTINCT FROM NEW.payload->>'runId'
    AND OLD.payload->>'agentId' IS NOT DISTINCT FROM NEW.payload->>'agentId'
    AND OLD.payload->>'threadId' IS NOT DISTINCT FROM NEW.payload->>'threadId' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = NEW.run_id AND r.id::text = NEW.payload->>'runId'
      AND r.agent_id::text = NEW.payload->>'agentId'
      AND r.thread_id::text = NEW.payload->>'threadId'
  ) AND public.consume_independent_run_admission(NEW.run_id, 'queue') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'check_violation';
END;
$$;

-- The link trigger assigns NEW.run_id first on insert.
CREATE TRIGGER zz_enforce_queued_run_admission
  BEFORE INSERT OR UPDATE OF topic, payload, run_id ON queue_jobs
  FOR EACH ROW EXECUTE FUNCTION enforce_queued_run_admission();

CREATE FUNCTION enforce_task_set_attempt_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.run_id = NEW.run_id AND OLD.item_id = NEW.item_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.runs r JOIN public.task_set_items item ON item.id = NEW.item_id
    JOIN public.task_sets controller ON controller.id = item.task_set_id
    WHERE r.id = NEW.run_id AND r.agent_id = controller.execution_agent_id
      AND r.thread_id = controller.execution_thread_id
  ) AND public.consume_independent_run_admission(NEW.run_id, 'task_set_attempt') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER enforce_task_set_attempt_admission
  BEFORE INSERT OR UPDATE OF run_id, item_id ON task_set_attempts
  FOR EACH ROW EXECUTE FUNCTION enforce_task_set_attempt_admission();

COMMIT;

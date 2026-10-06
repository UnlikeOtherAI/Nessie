ALTER TABLE outcome_jobs ADD COLUMN goal_revision INTEGER NOT NULL DEFAULT 0, ADD COLUMN goal_metadata JSONB;
ALTER TABLE agent_ticket_work ADD COLUMN goal_revision INTEGER NOT NULL DEFAULT 0, ADD COLUMN goal_metadata JSONB;
ALTER TABLE runs ADD COLUMN goal_owner_kind TEXT, ADD COLUMN goal_owner_id UUID, ADD COLUMN goal_revision INTEGER,
 ADD COLUMN goal_budget_root_run_id UUID, ADD COLUMN goal_budget_state JSONB;
CREATE UNIQUE INDEX outcome_jobs_unfinished_goal_thread ON outcome_jobs(origin_thread_id)
 WHERE goal_metadata IS NOT NULL AND status NOT IN ('completed', 'stopped');
CREATE UNIQUE INDEX ticket_work_unfinished_goal_thread ON agent_ticket_work(thread_id)
 WHERE goal_metadata IS NOT NULL AND status NOT IN ('done', 'cancelled');
ALTER TABLE runs ADD CONSTRAINT runs_goal_binding CHECK ((goal_owner_kind IS NULL AND goal_owner_id IS NULL AND goal_revision IS NULL AND goal_budget_root_run_id IS NULL)
 OR (goal_owner_kind IN ('outcome_job','ticket_work') AND goal_owner_id IS NOT NULL AND goal_revision > 0 AND goal_budget_root_run_id IS NOT NULL));
-- A thread is one execution surface even when owners come from different tables.
-- Serialize both adapters on the canonical thread row, then check the other owner.
CREATE FUNCTION enforce_one_unfinished_goal_per_thread() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE thread_key uuid;
BEGIN
 IF NEW.goal_metadata IS NULL THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME = 'outcome_jobs' THEN
  IF NEW.status IN ('completed','stopped') THEN RETURN NEW; END IF;
  thread_key := NEW.origin_thread_id;
 ELSE
  IF NEW.status IN ('done','cancelled') THEN RETURN NEW; END IF;
  thread_key := NEW.thread_id;
 END IF;
 PERFORM id FROM threads WHERE id = thread_key FOR UPDATE;
 IF TG_TABLE_NAME = 'outcome_jobs' THEN
  IF EXISTS (SELECT 1 FROM agent_ticket_work WHERE thread_id = thread_key AND goal_metadata IS NOT NULL
    AND status NOT IN ('done','cancelled')) THEN RAISE EXCEPTION 'An unfinished goal already owns this thread' USING ERRCODE='23505'; END IF;
 ELSE
  IF EXISTS (SELECT 1 FROM outcome_jobs WHERE origin_thread_id = thread_key AND goal_metadata IS NOT NULL
    AND status NOT IN ('completed','stopped')) THEN RAISE EXCEPTION 'An unfinished goal already owns this thread' USING ERRCODE='23505'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER outcome_job_goal_thread BEFORE INSERT OR UPDATE OF goal_metadata,status ON outcome_jobs
 FOR EACH ROW EXECUTE FUNCTION enforce_one_unfinished_goal_per_thread();
CREATE TRIGGER ticket_work_goal_thread BEFORE INSERT OR UPDATE OF goal_metadata,status ON agent_ticket_work
 FOR EACH ROW EXECUTE FUNCTION enforce_one_unfinished_goal_per_thread();

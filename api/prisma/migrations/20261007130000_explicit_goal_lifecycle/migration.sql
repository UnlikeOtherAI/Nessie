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

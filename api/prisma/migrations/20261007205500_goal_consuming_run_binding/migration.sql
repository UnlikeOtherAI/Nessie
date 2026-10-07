-- Helpers consume the shared root allowance without owning or controlling a Goal.
ALTER TABLE runs DROP CONSTRAINT runs_goal_binding;
ALTER TABLE runs ADD CONSTRAINT runs_goal_binding CHECK (
 (goal_owner_kind IS NULL AND goal_owner_id IS NULL AND goal_revision IS NULL)
 OR (goal_owner_kind IN ('outcome_job','ticket_work') AND goal_owner_id IS NOT NULL
   AND goal_revision > 0 AND goal_budget_root_run_id IS NOT NULL)
);

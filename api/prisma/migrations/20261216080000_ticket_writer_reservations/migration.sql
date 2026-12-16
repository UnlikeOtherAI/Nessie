-- A session slot limits a Computer. This claim belongs to a ticket, including
-- across reassignment. Neither a missing heartbeat nor a new run expires it.
ALTER TABLE executor_host_sessions ADD COLUMN closed_at timestamp(3);
ALTER TABLE executor_commands ADD COLUMN ticket_reviewer_fence jsonb;
ALTER TABLE dev_thread_links ADD COLUMN poll_position integer, ADD COLUMN fenced_at timestamp(3);
CREATE TABLE dev_ticket_writers (
  id uuid PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  work_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  project_id uuid NOT NULL,
  team_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  assignment_revision integer NOT NULL,
  generation integer NOT NULL,
  source text NOT NULL CHECK (source IN ('native', 't3')),
  machine_id uuid,
  request_key uuid NOT NULL,
  session_id text,
  parent_thread_id text,
  pending_turn uuid,
  pending_digest text,
  withdrawn_at timestamp(3),
  intent jsonb NOT NULL,
  configured jsonb,
  observed jsonb,
  worktree text,
  branch text,
  last_run_id text,
  last_wake text,
  pr_number integer,
  pr_head text,
  pr_attempt_at timestamp(3),
  publication jsonb,
  shutdown jsonb,
  no_work boolean NOT NULL DEFAULT false,
  dispatched_at timestamp(3),
  checked_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at timestamp(3),
  UNIQUE (task_id, request_key)
);
CREATE UNIQUE INDEX dev_ticket_one_writer ON dev_ticket_writers (task_id) WHERE released_at IS NULL;
CREATE INDEX dev_ticket_writer_checks ON dev_ticket_writers (checked_at, id)
  WHERE released_at IS NULL AND source = 't3';
CREATE UNIQUE INDEX dev_ticket_writer_remote ON dev_ticket_writers (machine_id, session_id)
  WHERE source = 'native' AND session_id IS NOT NULL;

-- A request can complete before its caller receives the reply. Retain every
-- accepted run rather than deduplicating only the latest turn.
CREATE TABLE dev_ticket_turns (
  writer_id uuid NOT NULL REFERENCES dev_ticket_writers(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  digest text NOT NULL,
  run_id text NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY(writer_id, request_key)
);

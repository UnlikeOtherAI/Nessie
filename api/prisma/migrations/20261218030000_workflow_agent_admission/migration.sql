-- A system message is never proof of authority. Bind the exact queue root to
-- the admitted workflow operation inside its original enqueue transaction.
CREATE TABLE workflow_agent_requests (
  run_id uuid PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  workflow_run_id uuid NOT NULL REFERENCES workflow_runs_v2(id) ON DELETE RESTRICT,
  -- Retain the binding after a message deletion so admission fails closed.
  message_id uuid UNIQUE NOT NULL,
  agent_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  delegated_actor_id uuid NOT NULL,
  grant_id uuid,
  request_path text NOT NULL
);
CREATE INDEX workflow_agent_requests_workflow ON workflow_agent_requests(workflow_run_id);

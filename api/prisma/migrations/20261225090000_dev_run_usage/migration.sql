-- What the T3 Code threads of a ticket have used, as T3 recorded it. A thread is
-- listed once per connected T3 environment; a run is counted once per ticket.
CREATE TABLE dev_usage_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  project_id uuid NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  environment_id uuid NOT NULL REFERENCES dev_environments(id) ON DELETE CASCADE,
  thread_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('implementer', 'reviewer', 'helper')),
  requested_at timestamp(3),
  observed_at timestamp(3),
  changed_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX dev_usage_threads_thread_key ON dev_usage_threads (environment_id, thread_id);
CREATE INDEX dev_usage_threads_task_idx ON dev_usage_threads (task_id);

-- A null counter is one the provider did not report. It is never stored as zero.
CREATE TABLE dev_run_usage (
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  run_id text NOT NULL,
  usage_thread_id uuid NOT NULL REFERENCES dev_usage_threads(id) ON DELETE CASCADE,
  ordinal integer NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL,
  models text[] NOT NULL,
  effort text,
  coverage text NOT NULL CHECK (coverage IN ('complete', 'partial', 'unavailable', 'not_started')),
  input_tokens bigint,
  cache_read_tokens bigint,
  cache_write_tokens bigint,
  output_tokens bigint,
  other_input_tokens bigint,
  other_output_tokens bigint,
  started_at timestamp(3),
  completed_at timestamp(3),
  observed_at timestamp(3) NOT NULL,
  PRIMARY KEY (task_id, run_id)
);
CREATE INDEX dev_run_usage_thread_idx ON dev_run_usage (usage_thread_id);

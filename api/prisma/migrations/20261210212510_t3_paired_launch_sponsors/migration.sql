CREATE TABLE t3_paired_launch_grants (
  id uuid PRIMARY KEY,
  credential_id uuid NOT NULL REFERENCES agent_access_credentials(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  executor_id uuid NOT NULL,
  environment_id text NOT NULL,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewer_subject text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  FOREIGN KEY (executor_id, environment_id) REFERENCES executor_t3_environments(executor_id, environment_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX t3_paired_launch_grants_active_key
  ON t3_paired_launch_grants (credential_id, team_id, executor_id, environment_id) WHERE revoked_at IS NULL;

CREATE TABLE t3_paired_launch_occurrences (
  grant_id uuid NOT NULL REFERENCES t3_paired_launch_grants(id) ON DELETE CASCADE,
  executor_id uuid NOT NULL,
  environment_id text NOT NULL,
  command_id text NOT NULL,
  request_digest text NOT NULL,
  trigger_id uuid NOT NULL,
  delivery_id uuid NOT NULL UNIQUE,
  PRIMARY KEY (grant_id, command_id)
);

CREATE UNIQUE INDEX t3_paired_launch_occurrences_target_command_key
  ON t3_paired_launch_occurrences(executor_id, environment_id, command_id);

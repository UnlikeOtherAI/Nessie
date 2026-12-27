-- Live progress: one piece of an agent's work that one person watches on their
-- phone (docs/standards/live-progress.md).
ALTER TABLE device_tokens
  ADD COLUMN live_progress boolean NOT NULL DEFAULT false,
  ADD COLUMN live_activity_start_token text;

CREATE TABLE live_progress (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE ON UPDATE CASCADE,
  thread_id uuid NOT NULL REFERENCES threads(id) ON DELETE CASCADE ON UPDATE CASCADE,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE ON UPDATE CASCADE,
  todo_id uuid REFERENCES agent_todos(id) ON DELETE SET NULL ON UPDATE CASCADE,
  content jsonb,
  revision integer NOT NULL DEFAULT 0,
  changed_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  next_check_at timestamp(3) DEFAULT CURRENT_TIMESTAMP,
  started_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at timestamp(3)
);
CREATE INDEX live_progress_next_check_at_idx ON live_progress (next_check_at);
CREATE INDEX live_progress_user_id_organization_id_ended_at_idx
  ON live_progress (user_id, organization_id, ended_at);
CREATE INDEX live_progress_organization_id_idx ON live_progress (organization_id);
CREATE INDEX live_progress_team_id_idx ON live_progress (team_id);
CREATE INDEX live_progress_agent_id_idx ON live_progress (agent_id);
CREATE INDEX live_progress_thread_id_idx ON live_progress (thread_id);
CREATE INDEX live_progress_channel_id_idx ON live_progress (channel_id);
CREATE INDEX live_progress_todo_id_idx ON live_progress (todo_id);

CREATE TABLE live_progress_tickets (
  live_progress_id uuid NOT NULL REFERENCES live_progress(id) ON DELETE CASCADE ON UPDATE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY (live_progress_id, task_id)
);
CREATE INDEX live_progress_tickets_task_id_idx ON live_progress_tickets (task_id);

CREATE TABLE live_progress_devices (
  id uuid PRIMARY KEY,
  live_progress_id uuid NOT NULL REFERENCES live_progress(id) ON DELETE CASCADE ON UPDATE CASCADE,
  device_token_id uuid NOT NULL REFERENCES device_tokens(id) ON DELETE CASCADE ON UPDATE CASCADE,
  report_key text NOT NULL,
  activity_token text,
  started_at timestamp(3),
  sent_revision integer,
  sent_words boolean NOT NULL DEFAULT true,
  ended_at timestamp(3)
);
CREATE UNIQUE INDEX live_progress_devices_report_key_key ON live_progress_devices (report_key);
CREATE UNIQUE INDEX live_progress_devices_live_progress_id_device_token_id_key
  ON live_progress_devices (live_progress_id, device_token_id);
CREATE INDEX live_progress_devices_device_token_id_idx ON live_progress_devices (device_token_id);

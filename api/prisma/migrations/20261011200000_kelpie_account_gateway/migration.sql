CREATE TABLE kelpie_devices (
  id uuid PRIMARY KEY,
  owner_issuer text NOT NULL,
  owner_subject text NOT NULL,
  installation_id uuid NOT NULL,
  label text NOT NULL,
  platform text NOT NULL,
  capabilities text[] NOT NULL,
  lifecycle text NOT NULL DEFAULT 'ready' CHECK (lifecycle IN ('ready','paused','signed_out')),
  model_ready boolean NOT NULL DEFAULT false,
  generation uuid NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kelpie_devices_owner_issuer_owner_subject_installation_id_key UNIQUE(owner_issuer, owner_subject, installation_id)
);
CREATE INDEX kelpie_devices_owner_issuer_owner_subject_last_seen_at_idx ON kelpie_devices(owner_issuer, owner_subject, last_seen_at DESC);
CREATE TABLE kelpie_jobs (
  id uuid PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES kelpie_devices(id) ON DELETE CASCADE,
  owner_issuer text NOT NULL,
  owner_subject text NOT NULL,
  requester_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  tool_call_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('tabs','open','navigate','snapshot','click','type','scroll','back','forward','reload','extract')),
  tab_id text,
  tab_version text,
  attempt_id uuid NOT NULL,
  command_seq integer NOT NULL DEFAULT 1 CHECK(command_seq > 0),
  event_seq integer NOT NULL DEFAULT 0 CHECK(event_seq >= 0),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','accepted','progress','completed','failed','cancelled','expired')),
  input_ciphertext text NOT NULL,
  result_ciphertext text,
  resume_state jsonb,
  wait_run_id uuid,
  resumed_run_id uuid,
  waiter_registered_at timestamptz,
  cancel_requested_at timestamptz,
  deadline timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT kelpie_jobs_run_id_tool_call_id_key UNIQUE(run_id,tool_call_id),
  CONSTRAINT kelpie_jobs_tab_pin CHECK(operation IN ('tabs','open') OR (tab_id IS NOT NULL AND tab_version IS NOT NULL))
);
CREATE INDEX kelpie_jobs_device_id_state_created_at_idx ON kelpie_jobs(device_id,state,created_at);
CREATE INDEX kelpie_jobs_state_deadline_idx ON kelpie_jobs(state,deadline);
CREATE INDEX kelpie_jobs_team_id_owner_issuer_owner_subject_created_at_idx ON kelpie_jobs(team_id,owner_issuer,owner_subject,created_at DESC);

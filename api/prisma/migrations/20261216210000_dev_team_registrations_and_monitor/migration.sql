ALTER TABLE public.executors ADD COLUMN dev_monitor_ciphertext text;
ALTER TABLE public.dev_session_slots ADD COLUMN launch_key text;
CREATE INDEX dev_session_slots_launch_key_idx ON public.dev_session_slots (executor_id, launch_key);

CREATE TABLE public.dev_t3_launch_routes (
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  executor_id uuid NOT NULL,
  command_id uuid NOT NULL UNIQUE,
  PRIMARY KEY (team_id, request_key)
);

ALTER TABLE public.dev_environments
  ADD CONSTRAINT dev_environments_selected_instance_key UNIQUE (instance_id, organization_id, team_id),
  DROP CONSTRAINT dev_environments_instance_id_key;

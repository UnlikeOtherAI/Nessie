ALTER TABLE dev_thread_links
  ADD COLUMN pause_attempt_at TIMESTAMP(3),
  ADD COLUMN pause_delivered_at TIMESTAMP(3),
  ADD COLUMN turn_key UUID;
CREATE INDEX dev_environments_machine_idx ON dev_environments(machine_id) WHERE instance_id IS NOT NULL;
CREATE INDEX dev_thread_links_active_idx ON dev_thread_links(environment_id)
  WHERE state IN ('starting', 'working', 'waiting', 'unknown');

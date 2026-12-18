ALTER TABLE dev_environments ADD COLUMN remote_environment_id TEXT;
CREATE INDEX dev_environments_remote_identity_idx ON dev_environments (remote_environment_id);
CREATE INDEX dev_thread_links_physical_thread_idx ON dev_thread_links (thread_id);

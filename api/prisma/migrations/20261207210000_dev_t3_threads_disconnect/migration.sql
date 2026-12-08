ALTER TABLE dev_environments
  DROP CONSTRAINT dev_environments_instance_id_fkey,
  ALTER COLUMN instance_id DROP NOT NULL,
  ADD CONSTRAINT dev_environments_instance_id_fkey FOREIGN KEY (instance_id)
    REFERENCES mcp_server_instances(id) ON DELETE SET NULL;

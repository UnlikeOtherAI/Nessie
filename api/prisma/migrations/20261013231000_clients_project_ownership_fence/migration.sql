-- A CHECK must return false, not SQL NULL, for a project-free ordinary room.
ALTER TABLE channels DROP CONSTRAINT channels_project_ownership_check;
ALTER TABLE channels ADD CONSTRAINT channels_project_ownership_check CHECK (
  (system_channel_type IS NOT DISTINCT FROM 'client_channel' AND project_id IS NULL)
  OR (system_channel_type IS DISTINCT FROM 'client_channel' AND project_id IS NOT NULL)
);

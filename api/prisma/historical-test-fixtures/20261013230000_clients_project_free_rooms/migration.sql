-- Clients owns these activity rooms. Preserve every room and all its work.
ALTER TABLE channels ALTER COLUMN project_id DROP NOT NULL;
UPDATE channels SET project_id = NULL WHERE system_channel_type = 'client_channel';
ALTER TABLE channels ADD CONSTRAINT channels_project_ownership_check CHECK (
  (system_channel_type = 'client_channel' AND project_id IS NULL)
  OR (system_channel_type IS DISTINCT FROM 'client_channel' AND project_id IS NOT NULL)
);

ALTER TABLE comms_streams ADD COLUMN provider_folder_id TEXT;
ALTER TABLE comms_streams ADD COLUMN mail_automation_excluded BOOLEAN NOT NULL DEFAULT false;

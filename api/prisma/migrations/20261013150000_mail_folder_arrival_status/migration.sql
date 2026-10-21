ALTER TABLE "mailbox_connections"
ADD COLUMN "mail_folder_status" JSONB NOT NULL DEFAULT '{}';

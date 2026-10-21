ALTER TABLE "comms_connections" ADD COLUMN "mail_automation_settings" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "mailbox_connections" ADD COLUMN "mail_automation_settings" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "email_messages" ADD COLUMN "outbound_attachments" JSONB NOT NULL DEFAULT '[]';

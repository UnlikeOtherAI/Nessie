-- These product evidence rows are new; refuse an unsafe migration of any raw-key data.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "sms_documents") THEN
    RAISE EXCEPTION 'SMS documents require FileService attachment migration before upgrade';
  END IF;
END $$;
ALTER TABLE "sms_documents" RENAME COLUMN "storage_key" TO "attachment_id";
ALTER TABLE "sms_documents" ALTER COLUMN "attachment_id" TYPE UUID USING "attachment_id"::uuid;
CREATE INDEX "sms_documents_attachment_id_idx" ON "sms_documents"("attachment_id");
ALTER TABLE "sms_documents" ADD CONSTRAINT "sms_documents_attachment_id_fkey"
  FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "run_document_sessions_saved_attachment_idx"
  ON "run_document_sessions" ("page_id", "attachment_id") WHERE "attachment_id" IS NOT NULL;

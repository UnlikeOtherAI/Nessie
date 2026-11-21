CREATE TABLE knowledge_archive_file_cleanups (
  page_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  attribution jsonb NOT NULL,
  folder_sync boolean NOT NULL,
  due_at timestamptz NOT NULL,
  PRIMARY KEY (page_id, operation_id)
);
CREATE INDEX knowledge_archive_file_cleanups_due ON knowledge_archive_file_cleanups (folder_sync, due_at);

-- The autosave pin check probes receipts by version before replacing a row.
CREATE INDEX CONCURRENTLY knowledge_creation_receipts_version_idx
  ON knowledge_page_creation_receipts (created_version_id);

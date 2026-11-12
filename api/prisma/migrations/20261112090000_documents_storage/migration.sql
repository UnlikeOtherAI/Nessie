ALTER TABLE knowledge_pages ADD COLUMN metadata_disclosure JSONB;

CREATE TABLE attachment_deletion_receipts (
  attachment_id UUID PRIMARY KEY,
  organization_id UUID NOT NULL,
  storage_key TEXT NOT NULL,
  thumbnail_key TEXT,
  size_bytes BIGINT NOT NULL,
  thumbnail_size_bytes BIGINT NOT NULL DEFAULT 0,
  scope JSONB NOT NULL,
  attribution JSONB NOT NULL,
  lease_token UUID,
  lease_until TIMESTAMP(3),
  next_attempt_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempts INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX attachment_deletion_pending_idx ON attachment_deletion_receipts(completed_at, next_attempt_at);

ALTER TABLE knowledge_page_creation_receipts ADD COLUMN staged_attachments JSONB, ADD COLUMN staged_at TIMESTAMP(3);

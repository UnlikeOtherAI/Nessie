-- Locate legacy abandoned root stamps without scanning the full document library.
CREATE INDEX knowledge_pages_pending_transfer ON knowledge_pages (id)
  WHERE metadata->'transfer'->>'transferId' IS NOT NULL;

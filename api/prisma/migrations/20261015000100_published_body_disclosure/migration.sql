-- Exact derived published bodies reuse the revocable disclosure-grant lifecycle.
ALTER TABLE disclosure_grants ALTER COLUMN message_id DROP NOT NULL;
ALTER TABLE disclosure_grants
  ADD COLUMN knowledge_version_id uuid REFERENCES knowledge_page_versions(id) ON DELETE CASCADE,
  ADD COLUMN content_hash text,
  ADD COLUMN basis_hash text,
  ADD COLUMN team_id uuid;
ALTER TABLE disclosure_grants ADD CONSTRAINT disclosure_grants_subject_check CHECK (
  (message_id IS NOT NULL AND knowledge_version_id IS NULL AND audience_kind IN ('user', 'channel'))
  OR (message_id IS NULL AND knowledge_version_id IS NOT NULL AND audience_kind = 'project'
    AND content_hash IS NOT NULL AND basis_hash IS NOT NULL AND team_id IS NOT NULL)
);
CREATE UNIQUE INDEX disclosure_grants_version_audience_key
  ON disclosure_grants(knowledge_version_id, audience_kind, audience_id);

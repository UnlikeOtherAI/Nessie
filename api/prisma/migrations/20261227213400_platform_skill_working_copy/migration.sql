-- Never discard a previous save or reopen a version pinned by a release, including revoked releases.
ALTER TABLE platform_skill_versions ADD COLUMN active_draft boolean NOT NULL DEFAULT false;

WITH heads AS (
  SELECT DISTINCT ON (page_id) page_id, id
  FROM platform_skill_versions ORDER BY page_id, version_number DESC
), pinned AS (
  SELECT DISTINCT entry.value ->> 'versionId' AS id
  FROM platform_skill_releases r CROSS JOIN LATERAL jsonb_each(r.documents) AS entry
)
UPDATE platform_skill_versions v SET active_draft = true
FROM heads h JOIN platform_skill_pages p ON p.id = h.page_id
WHERE v.id = h.id AND p.kind = 'document' AND h.id IS DISTINCT FROM p.published_version_id
  AND NOT EXISTS (SELECT 1 FROM pinned WHERE pinned.id = h.id::text);

CREATE UNIQUE INDEX platform_skill_one_working_copy
  ON platform_skill_versions(page_id) WHERE active_draft;

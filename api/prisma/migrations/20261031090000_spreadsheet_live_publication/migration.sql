-- A spreadsheet has one live workbook, not a separate draft/publication lane.
-- Repair the old default without changing archived/deleted pages or any grants.
UPDATE knowledge_pages AS page
SET status = 'published',
    published_version_id = version.id,
    open_version_id = NULL,
    revision = page.revision + 1,
    updated_at = CURRENT_TIMESTAMP
FROM spreadsheet_heads AS head
LEFT JOIN knowledge_page_versions AS version
  ON version.id = head.snapshot_version_id AND version.page_id = head.page_id
WHERE page.id = head.page_id
  AND page.kind = 'spreadsheet'
  AND page.status = 'draft'
  AND page.deleted_at IS NULL;

-- A document's history reads one page's change-journal rows newest first
-- (`readKnowledgePageChanges` in packages/knowledge/src/change-journal.ts).
-- The journal's own indexes are per space; without this one every open
-- document scanned the whole retention window.
CREATE INDEX CONCURRENTLY knowledge_change_journal_page_created_idx
  ON knowledge_change_journal (page_id, created_at DESC, seq DESC);

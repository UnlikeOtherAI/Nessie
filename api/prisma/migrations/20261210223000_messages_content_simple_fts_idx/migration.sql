-- Message search matches words in the simple configuration: no language is assumed,
-- so a Czech or German message is found by its own words. The shared message search
-- (packages/retrieval/src/messages.ts) reads this exact expression.
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_content_simple_fts_idx
  ON messages USING gin (to_tsvector('simple'::regconfig, content));

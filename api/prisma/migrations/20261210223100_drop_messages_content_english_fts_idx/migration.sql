-- No reader matches message content in the english configuration any more; the
-- simple index above replaces this one.
DROP INDEX CONCURRENTLY IF EXISTS messages_content_fts_idx;

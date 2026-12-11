-- The comment arm of ticket search matches only comments that are not deleted.
CREATE INDEX CONCURRENTLY task_comments_search_vector_idx
  ON task_comments USING gin (search_vector) WHERE deleted_at IS NULL;

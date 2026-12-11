-- Ticket search reads comment words in the `simple` configuration, which assumes no language.
-- Postgres fills the generated column, so no comment writer changes.
ALTER TABLE task_comments
  ADD COLUMN search_vector tsvector
  GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, COALESCE(body, ''::text))) STORED;

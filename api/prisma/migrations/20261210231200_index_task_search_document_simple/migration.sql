-- The words arm of ticket search: title, purpose and detail in the `simple` configuration.
-- The expression must stay identical to `ticketDocument` in packages/team-admin/src/ticket-search-match.ts.
CREATE INDEX CONCURRENTLY tasks_search_document_simple_idx
  ON tasks USING gin (to_tsvector('simple'::regconfig,
    COALESCE(title, ''::text) || ' '::text || COALESCE(purpose, ''::text) || ' '::text || COALESCE(detail, ''::text)));

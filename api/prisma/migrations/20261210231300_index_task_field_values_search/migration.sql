-- The custom field arm of ticket search: text and number values in the `simple` configuration.
-- The expression must stay identical to `fieldDocument` in packages/team-admin/src/ticket-search-match.ts.
CREATE INDEX CONCURRENTLY tasks_field_values_search_idx
  ON tasks USING gin (jsonb_to_tsvector('simple'::regconfig, field_values, '["string", "numeric"]'::jsonb));

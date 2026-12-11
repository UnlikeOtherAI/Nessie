-- No ticket reader uses the English document once ticket search reads the `simple` one.
DROP INDEX CONCURRENTLY IF EXISTS tasks_search_document_gin_idx;

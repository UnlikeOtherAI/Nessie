-- The existing immutable lease trigger compares every field except revocation
-- and local_checked_at, so this addition is fenced without changing 09000.
ALTER TABLE executor_t3_import_read_leases ADD COLUMN operation_binding jsonb;
ALTER TABLE executor_t3_import_read_leases ADD CONSTRAINT retained_operation_catalog_only
  CHECK (operation_binding IS NULL OR (purpose = 'catalog' AND jsonb_typeof(operation_binding) = 'object'));

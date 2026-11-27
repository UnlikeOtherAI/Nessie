-- PostgreSQL queues triggers for the same event in name order. The source balance
-- check reads the effect whose existence finance_native_receipt_complete verifies.
ALTER TRIGGER finance_native_check_source_prefixes ON finance_native_operations
  RENAME TO finance_native_source_prefixes;

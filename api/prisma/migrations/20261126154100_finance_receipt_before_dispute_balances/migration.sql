-- Validate the receipt and its effect before reading the invoice affected by a
-- dispute or allocation. PostgreSQL orders deferred INSERT triggers by name.
ALTER TRIGGER finance_native_dispute_receipt_complete ON finance_native_operations
  RENAME TO finance_native_validate_disputed_balance;

BEGIN;

-- Consolidate the two FileService pointers onto the column used by the live writer.
-- Keep the recorded digest of the stored bytes when it exists. Older FileService
-- uploads preserve the bytes as uploaded, so their original_sha256 remains sufficient.
LOCK TABLE finance_cash_receipts IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT FROM finance_cash_receipts
    WHERE attachment_id IS NOT NULL AND original_attachment_id IS NOT NULL
      AND attachment_id <> original_attachment_id
  ) THEN
    RAISE EXCEPTION 'A receipt has two different stored originals';
  END IF;
END;
$$;

DROP TRIGGER finance_cash_receipts_preserve_original ON finance_cash_receipts;
DROP TRIGGER finance_cash_receipt_original_immutable ON finance_cash_receipts;
DROP FUNCTION finance_cash_keep_receipt_original();
ALTER TABLE finance_cash_receipts DROP CONSTRAINT finance_cash_receipts_original_custody_check;

UPDATE finance_cash_receipts
SET original_attachment_id = attachment_id
WHERE original_attachment_id IS NULL AND attachment_id IS NOT NULL;

ALTER TABLE finance_cash_receipts
  DROP COLUMN attachment_id,
  ADD CONSTRAINT finance_cash_receipts_stored_sha256_check CHECK (
    stored_sha256 IS NULL OR (original_attachment_id IS NOT NULL AND stored_sha256 ~ '^sha256:[0-9a-f]{64}$')
  );
ALTER TABLE finance_cash_receipts VALIDATE CONSTRAINT finance_cash_receipts_one_original;

CREATE OR REPLACE FUNCTION finance_cash_preserve_receipt_original()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.original IS DISTINCT FROM OLD.original
    OR NEW.original_attachment_id IS DISTINCT FROM OLD.original_attachment_id
    OR NEW.original_sha256 IS DISTINCT FROM OLD.original_sha256
    OR NEW.stored_sha256 IS DISTINCT FROM OLD.stored_sha256
  THEN
    RAISE EXCEPTION 'Receipt original is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER finance_cash_receipts_preserve_original
  BEFORE UPDATE OF original, original_attachment_id, original_sha256, stored_sha256 ON finance_cash_receipts
  FOR EACH ROW EXECUTE FUNCTION finance_cash_preserve_receipt_original();

COMMIT;

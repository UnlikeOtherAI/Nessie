BEGIN;

ALTER TABLE finance_cash_receipts
  ALTER COLUMN original DROP NOT NULL,
  ADD COLUMN original_attachment_id uuid REFERENCES attachments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  DROP CONSTRAINT finance_cash_receipts_original_sha256_check,
  ADD CONSTRAINT finance_cash_receipts_one_original CHECK (num_nonnulls(original, original_attachment_id) = 1),
  ADD CONSTRAINT finance_cash_receipts_original_sha256_check CHECK (
    original_sha256 ~ '^[0-9a-f]{64}$'
    AND (original IS NULL OR original_sha256 = encode(sha256(original), 'hex'))
  );

ALTER TABLE finance_cash_statements
  ALTER COLUMN original DROP NOT NULL,
  ADD COLUMN original_attachment_id uuid REFERENCES attachments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT finance_cash_statements_one_original CHECK (num_nonnulls(original, original_attachment_id) = 1);

CREATE UNIQUE INDEX finance_cash_receipts_original_attachment_id_key
  ON finance_cash_receipts (original_attachment_id);
CREATE UNIQUE INDEX finance_cash_statements_original_attachment_id_key
  ON finance_cash_statements (original_attachment_id);

CREATE FUNCTION finance_cash_preserve_receipt_original()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.original IS DISTINCT FROM OLD.original
    OR NEW.original_attachment_id IS DISTINCT FROM OLD.original_attachment_id
    OR NEW.original_sha256 IS DISTINCT FROM OLD.original_sha256
  THEN
    RAISE EXCEPTION 'Receipt original is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER finance_cash_receipts_preserve_original
  BEFORE UPDATE OF original, original_attachment_id, original_sha256 ON finance_cash_receipts
  FOR EACH ROW EXECUTE FUNCTION finance_cash_preserve_receipt_original();

COMMIT;

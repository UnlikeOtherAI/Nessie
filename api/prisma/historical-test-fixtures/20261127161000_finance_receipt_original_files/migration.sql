BEGIN;

-- New receipt originals live in FileService, under its storage quota and usage ledger.
-- Receipts saved earlier keep their bytes here; a receipt has exactly one of the two.
ALTER TABLE finance_cash_receipts
  ADD COLUMN attachment_id uuid,
  ADD COLUMN stored_sha256 varchar(71),
  ALTER COLUMN original DROP NOT NULL,
  ADD CONSTRAINT finance_cash_receipts_attachment_id_fkey FOREIGN KEY (attachment_id)
    REFERENCES attachments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT finance_cash_receipts_original_custody_check CHECK (
    num_nonnulls(original, original_attachment_id, attachment_id) = 1 AND (attachment_id IS NULL) = (stored_sha256 IS NULL)
  );

CREATE UNIQUE INDEX finance_cash_receipts_attachment_id_key ON finance_cash_receipts (attachment_id);

-- The database cannot check a digest against bytes it does not hold, so what
-- names a saved original never changes. Retained bytes stay tied to their digest.
CREATE FUNCTION finance_cash_keep_receipt_original() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.original_sha256 IS DISTINCT FROM OLD.original_sha256 OR NEW.attachment_id IS DISTINCT FROM OLD.attachment_id
    OR NEW.stored_sha256 IS DISTINCT FROM OLD.stored_sha256 THEN
    RAISE EXCEPTION 'a saved receipt original cannot change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_cash_receipt_original_immutable BEFORE UPDATE ON finance_cash_receipts
  FOR EACH ROW EXECUTE FUNCTION finance_cash_keep_receipt_original();

COMMIT;

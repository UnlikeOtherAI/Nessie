BEGIN;

ALTER TABLE finance_cash_receipts
  ADD COLUMN original_sha256 varchar(64) NOT NULL DEFAULT '',
  ADD COLUMN receipt_number text NOT NULL DEFAULT '',
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN voided_at timestamptz(3);

UPDATE finance_cash_receipts SET original_sha256 = encode(sha256(original), 'hex');

-- The earlier cash-book writer omits the hash during a rolling deployment.
CREATE FUNCTION finance_cash_fill_receipt_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.original_sha256 = '' THEN
    NEW.original_sha256 := encode(sha256(NEW.original), 'hex');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER finance_cash_receipts_fill_hash_before_insert
  BEFORE INSERT ON finance_cash_receipts
  FOR EACH ROW EXECUTE FUNCTION finance_cash_fill_receipt_hash();

ALTER TABLE finance_cash_receipts
  ADD CONSTRAINT finance_cash_receipts_original_sha256_check
  CHECK (original_sha256 = encode(sha256(original), 'hex'));

CREATE INDEX finance_cash_receipts_book_id_original_sha256_idx
  ON finance_cash_receipts (book_id, original_sha256);

CREATE TABLE finance_cash_receipt_changes (
  book_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  kind text NOT NULL,
  recorded_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  previous jsonb,
  reason text,
  CONSTRAINT finance_cash_receipt_changes_pkey PRIMARY KEY (book_id, receipt_id, revision),
  CONSTRAINT finance_cash_receipt_changes_book_id_receipt_id_fkey
    FOREIGN KEY (book_id, receipt_id) REFERENCES finance_cash_receipts (book_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT finance_cash_receipt_changes_facts_check CHECK (
    (kind IN ('saved', 'posted') AND previous IS NULL AND reason IS NULL)
    OR (kind = 'edited' AND previous IS NOT NULL AND reason IS NULL)
    OR (kind = 'voided' AND previous IS NULL AND reason IS NOT NULL AND length(reason) BETWEEN 1 AND 500)
  )
);

COMMIT;

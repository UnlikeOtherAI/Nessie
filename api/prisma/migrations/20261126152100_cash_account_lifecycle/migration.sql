BEGIN;
ALTER TABLE finance_cash_accounts ADD COLUMN archived_at TIMESTAMP(3);

ALTER TABLE finance_cash_entries ADD COLUMN reverses_id UUID,
  ADD CONSTRAINT finance_cash_entries_account_id_reverses_id_fkey
  FOREIGN KEY (account_id, reverses_id) REFERENCES finance_cash_entries(account_id, id)
  ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT finance_cash_entries_reverses_other_entry
  CHECK (id <> reverses_id);

CREATE UNIQUE INDEX finance_cash_entries_account_id_reverses_id_key ON finance_cash_entries(account_id, reverses_id);
CREATE INDEX finance_cash_entries_book_id_account_id_booked_on_id_idx ON finance_cash_entries(book_id, account_id, booked_on, id);
CREATE INDEX finance_cash_entries_book_id_transfer_key_idx ON finance_cash_entries(book_id, transfer_key);
COMMIT;

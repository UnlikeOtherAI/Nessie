CREATE TABLE finance_period_evidence (
  book_id uuid NOT NULL REFERENCES finance_cash_books(id) ON DELETE RESTRICT,
  month varchar(7) NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  attachment_id uuid NOT NULL REFERENCES finance_retained_files(attachment_id) ON DELETE RESTRICT,
  PRIMARY KEY (book_id, month, attachment_id)
);

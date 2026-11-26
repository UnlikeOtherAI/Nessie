BEGIN;

CREATE TABLE finance_cash_statements (
  id UUID PRIMARY KEY,
  book_id UUID NOT NULL,
  account_id UUID NOT NULL,
  end_on DATE NOT NULL,
  closing_amount DECIMAL(21,3) NOT NULL,
  content_hash CHAR(64) NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  filename TEXT,
  original BYTEA NOT NULL CHECK (octet_length(original) BETWEEN 1 AND 524288),
  imported_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  imported_by UUID NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  closed BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT finance_cash_statements_scope_key UNIQUE (book_id, account_id, id),
  CONSTRAINT finance_cash_statements_account_id_content_hash_key UNIQUE (account_id, content_hash),
  CONSTRAINT finance_cash_statements_book_id_account_id_fkey FOREIGN KEY (book_id, account_id)
    REFERENCES finance_cash_accounts(book_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX finance_cash_statements_period_idx ON finance_cash_statements (book_id, account_id, closed, end_on);
CREATE INDEX finance_cash_statements_book_id_end_on_id_idx ON finance_cash_statements (book_id, end_on, id);

ALTER TABLE finance_cash_statement_lines
  ADD COLUMN statement_id UUID,
  ADD COLUMN source_row INTEGER,
  ADD CHECK ((statement_id IS NULL AND source_row IS NULL) OR (statement_id IS NOT NULL AND source_row >= 2 AND source_row IS NOT NULL)),
  ADD CONSTRAINT finance_cash_statement_lines_statement_scope_fkey
    FOREIGN KEY (book_id, account_id, statement_id) REFERENCES finance_cash_statements(book_id, account_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX finance_cash_statement_lines_statement_id_idx ON finance_cash_statement_lines (statement_id);

CREATE TABLE finance_cash_statement_events (
  statement_id UUID NOT NULL REFERENCES finance_cash_statements(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  sequence INTEGER NOT NULL CHECK (sequence >= 2),
  action TEXT NOT NULL CHECK (action IN ('closed', 'reopened', 'corrected')),
  reason TEXT,
  end_on DATE NOT NULL,
  closing_amount DECIMAL(21,3) NOT NULL,
  previous_end_on DATE,
  previous_closing_amount DECIMAL(21,3),
  recorded_balance DECIMAL(30,3) NOT NULL,
  recorded_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actor_id UUID NOT NULL,
  PRIMARY KEY (statement_id, sequence),
  CHECK ((action = 'closed' AND reason IS NULL)
    OR (action IN ('reopened', 'corrected') AND reason IS NOT NULL AND char_length(btrim(reason)) BETWEEN 1 AND 240)),
  CHECK ((action = 'corrected' AND previous_end_on IS NOT NULL AND previous_closing_amount IS NOT NULL)
    OR (action IN ('closed', 'reopened') AND previous_end_on IS NULL AND previous_closing_amount IS NULL))
);

COMMIT;

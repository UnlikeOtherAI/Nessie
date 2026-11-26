CREATE TABLE finance_cash_report_exports (
  id uuid PRIMARY KEY,
  book_id uuid NOT NULL REFERENCES finance_cash_books(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  actor_id text NOT NULL,
  command_key uuid NOT NULL,
  period_key varchar(32) NOT NULL,
  payload jsonb NOT NULL,
  receivables_included boolean NOT NULL,
  saved_at timestamptz(3) NOT NULL,
  CONSTRAINT finance_cash_report_exports_actor_command_key UNIQUE (book_id, actor_id, command_key)
);

CREATE INDEX finance_cash_report_exports_period_idx
  ON finance_cash_report_exports (book_id, actor_id, period_key, saved_at DESC);

CREATE FUNCTION finance_cash_report_export_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Frozen cash reports are immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER finance_cash_report_export_immutable
  BEFORE UPDATE ON finance_cash_report_exports
  FOR EACH ROW EXECUTE FUNCTION finance_cash_report_export_immutable();

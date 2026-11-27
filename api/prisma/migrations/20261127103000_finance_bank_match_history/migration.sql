BEGIN;

CREATE TABLE finance_cash_bank_match_events (
  id BIGSERIAL PRIMARY KEY,
  line_id UUID NOT NULL REFERENCES finance_cash_statement_lines (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  key UUID NOT NULL,
  actor_id UUID NOT NULL,
  recorded_at TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
  previous_entries JSONB NOT NULL,
  entries JSONB NOT NULL,
  CONSTRAINT finance_cash_bank_match_events_line_id_key_key UNIQUE (line_id, key),
  CONSTRAINT finance_cash_bank_match_events_actual_change CHECK (previous_entries <> entries
    AND jsonb_typeof(previous_entries) = 'array' AND jsonb_typeof(entries) = 'array')
);

CREATE INDEX finance_cash_bank_match_events_line_id_id_idx ON finance_cash_bank_match_events (line_id, id);

CREATE FUNCTION finance_cash_preserve_bank_match_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'cash bank match events are append-only' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER finance_cash_bank_match_event_immutable
  BEFORE UPDATE OR DELETE ON finance_cash_bank_match_events
  FOR EACH ROW EXECUTE FUNCTION finance_cash_preserve_bank_match_event();

COMMIT;

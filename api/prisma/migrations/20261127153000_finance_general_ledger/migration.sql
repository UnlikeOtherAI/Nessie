CREATE TABLE finance_gl_books (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  currency VARCHAR(3) NOT NULL CHECK (currency IN ('GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD')),
  opens_on DATE NOT NULL
);
CREATE UNIQUE INDEX finance_gl_books_organization_id_team_id_key ON finance_gl_books(organization_id, team_id);

CREATE TABLE finance_gl_operations (
  id UUID PRIMARY KEY,
  book_id UUID NOT NULL REFERENCES finance_gl_books(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  key UUID NOT NULL,
  sequence BIGINT NOT NULL CHECK (sequence BETWEEN 1 AND 999999999999999999),
  actor_id TEXT NOT NULL CHECK (actor_id <> ''),
  input_hash CHAR(64) NOT NULL,
  action VARCHAR(12) NOT NULL,
  journal_kind VARCHAR(12),
  memo VARCHAR(240),
  effective_on DATE,
  reverses_id UUID,
  recorded_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  writer_xid TEXT NOT NULL DEFAULT (pg_current_xact_id())::text,
  CHECK ((action IN ('setup', 'account') AND effective_on IS NULL AND memo IS NULL
      AND journal_kind IS NULL AND reverses_id IS NULL)
    OR (effective_on IS NOT NULL AND memo IS NOT NULL AND btrim(memo) <> '' AND (
      (action = 'close' AND journal_kind IS NULL AND reverses_id IS NULL)
      OR (action = 'post' AND journal_kind IS NOT NULL
        AND journal_kind IN ('opening', 'manual', 'accrual', 'adjustment') AND reverses_id IS NULL)
      OR (action = 'reverse' AND journal_kind = 'reversal' AND journal_kind IS NOT NULL AND reverses_id IS NOT NULL))))
);
CREATE UNIQUE INDEX finance_gl_operations_book_id_id_key ON finance_gl_operations(book_id, id);
CREATE UNIQUE INDEX finance_gl_operations_book_id_key_key ON finance_gl_operations(book_id, key);
CREATE UNIQUE INDEX finance_gl_operations_book_id_sequence_key ON finance_gl_operations(book_id, sequence);
CREATE UNIQUE INDEX finance_gl_operations_book_id_reverses_id_key ON finance_gl_operations(book_id, reverses_id);
CREATE INDEX finance_gl_operations_book_id_effective_on_sequence_idx ON finance_gl_operations(book_id, effective_on, sequence);
ALTER TABLE finance_gl_operations ADD CONSTRAINT finance_gl_operations_book_id_reverses_id_fkey
  FOREIGN KEY (book_id, reverses_id) REFERENCES finance_gl_operations(book_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE finance_gl_accounts (
  id UUID PRIMARY KEY,
  book_id UUID NOT NULL,
  code VARCHAR(24) NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9.-]{0,23}$'),
  name VARCHAR(240) NOT NULL CHECK (btrim(name) <> ''),
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('asset', 'liability', 'equity', 'income', 'expense')),
  CONSTRAINT finance_gl_accounts_book_id_id_fkey FOREIGN KEY (book_id, id)
    REFERENCES finance_gl_operations(book_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX finance_gl_accounts_book_id_id_key ON finance_gl_accounts(book_id, id);
CREATE UNIQUE INDEX finance_gl_accounts_book_id_code_key ON finance_gl_accounts(book_id, code);

CREATE TABLE finance_gl_lines (
  book_id UUID NOT NULL,
  operation_id UUID NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 100),
  account_id UUID NOT NULL,
  side VARCHAR(6) NOT NULL CHECK (side IN ('debit', 'credit')),
  amount DECIMAL(21,3) NOT NULL CHECK (amount > 0 AND amount <> 'NaN'::numeric),
  PRIMARY KEY (operation_id, position),
  CONSTRAINT finance_gl_lines_book_id_operation_id_fkey FOREIGN KEY (book_id, operation_id)
    REFERENCES finance_gl_operations(book_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT finance_gl_lines_book_id_account_id_fkey FOREIGN KEY (book_id, account_id)
    REFERENCES finance_gl_accounts(book_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX finance_gl_lines_book_id_account_id_operation_id_idx ON finance_gl_lines(book_id, account_id, operation_id);

CREATE TABLE finance_gl_sources (
  book_id UUID NOT NULL,
  operation_id UUID NOT NULL,
  kind VARCHAR(24) NOT NULL CHECK (kind IN ('cash_entry', 'native_document', 'native_settlement',
    'native_refund', 'payable_bill', 'payable_adjustment')),
  source_id UUID NOT NULL,
  evidence JSONB NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
  PRIMARY KEY (book_id, kind, source_id),
  CONSTRAINT finance_gl_sources_book_id_operation_id_fkey FOREIGN KEY (book_id, operation_id)
    REFERENCES finance_gl_operations(book_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX finance_gl_sources_book_id_operation_id_idx ON finance_gl_sources(book_id, operation_id);

CREATE FUNCTION finance_gl_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  RAISE EXCEPTION 'general ledger history is immutable' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER finance_gl_books_immutable BEFORE UPDATE OR DELETE ON finance_gl_books
  FOR EACH ROW EXECUTE FUNCTION finance_gl_immutable();
CREATE TRIGGER finance_gl_operations_immutable BEFORE UPDATE OR DELETE ON finance_gl_operations
  FOR EACH ROW EXECUTE FUNCTION finance_gl_immutable();
CREATE TRIGGER finance_gl_accounts_immutable BEFORE UPDATE OR DELETE ON finance_gl_accounts
  FOR EACH ROW EXECUTE FUNCTION finance_gl_immutable();
CREATE TRIGGER finance_gl_lines_immutable BEFORE UPDATE OR DELETE ON finance_gl_lines
  FOR EACH ROW EXECUTE FUNCTION finance_gl_immutable();
CREATE TRIGGER finance_gl_sources_immutable BEFORE UPDATE OR DELETE ON finance_gl_sources
  FOR EACH ROW EXECUTE FUNCTION finance_gl_immutable();

CREATE FUNCTION finance_gl_scope_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF TG_TABLE_NAME = 'finance_gl_books' THEN
    PERFORM 1 FROM teams t JOIN projects p ON p.id = t.project_id
      WHERE t.id = NEW.team_id AND p.organization_id = NEW.organization_id FOR SHARE OF t, p;
    IF FOUND THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME = 'teams' THEN
    IF NOT EXISTS (SELECT 1 FROM finance_gl_books b JOIN projects p ON p.id = NEW.project_id
      WHERE b.team_id = OLD.id AND p.organization_id <> b.organization_id) THEN RETURN NEW; END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM finance_gl_books b JOIN teams t ON t.id = b.team_id
    WHERE t.project_id = OLD.id AND b.organization_id <> NEW.organization_id) THEN RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invalid general ledger team scope' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER finance_gl_book_scope BEFORE INSERT ON finance_gl_books
  FOR EACH ROW EXECUTE FUNCTION finance_gl_scope_guard();
CREATE TRIGGER finance_gl_team_scope BEFORE UPDATE OF project_id ON teams
  FOR EACH ROW EXECUTE FUNCTION finance_gl_scope_guard();
CREATE TRIGGER finance_gl_project_scope BEFORE UPDATE OF organization_id ON projects
  FOR EACH ROW EXECUTE FUNCTION finance_gl_scope_guard();

CREATE FUNCTION finance_gl_operation_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE book finance_gl_books; closed_through DATE; previous_sequence BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('finance-gl-book:' || NEW.book_id::text, 0));
  SELECT * INTO STRICT book FROM finance_gl_books WHERE id = NEW.book_id;
  SELECT COALESCE(max(sequence), 0), max(effective_on) FILTER (WHERE action = 'close')
    INTO previous_sequence, closed_through FROM finance_gl_operations WHERE book_id = NEW.book_id;
  IF NEW.sequence <> previous_sequence + 1 OR (NEW.action = 'setup') <> (previous_sequence = 0)
    OR NEW.effective_on < book.opens_on OR NEW.effective_on <= closed_through
    OR (NEW.journal_kind = 'opening' AND NEW.effective_on <> book.opens_on) THEN
    RAISE EXCEPTION 'invalid general ledger sequence or period' USING ERRCODE = '23514';
  END IF;
  IF NEW.action = 'reverse' AND NOT EXISTS (SELECT 1 FROM finance_gl_operations prior
    WHERE prior.book_id = NEW.book_id AND prior.id = NEW.reverses_id AND prior.action = 'post'
      AND prior.effective_on <= NEW.effective_on) THEN
    RAISE EXCEPTION 'invalid general ledger reversal' USING ERRCODE = '23514';
  END IF;
  NEW.writer_xid := pg_current_xact_id()::text;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER finance_gl_operation_guard BEFORE INSERT ON finance_gl_operations
  FOR EACH ROW EXECUTE FUNCTION finance_gl_operation_guard();

CREATE FUNCTION finance_gl_child_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE parent finance_gl_operations; operation_id UUID; currency_scale INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'finance_gl_accounts' THEN operation_id := NEW.id;
  ELSE operation_id := NEW.operation_id; END IF;
  SELECT * INTO STRICT parent FROM finance_gl_operations WHERE book_id = NEW.book_id AND id = operation_id;
  IF parent.writer_xid <> pg_current_xact_id()::text THEN
    RAISE EXCEPTION 'general ledger operation already sealed' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'finance_gl_accounts' AND parent.action = 'account' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'finance_gl_sources' AND parent.action = 'post' AND parent.journal_kind <> 'opening' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'finance_gl_lines' AND parent.action IN ('post', 'reverse') THEN
    SELECT CASE currency WHEN 'JPY' THEN 0 WHEN 'KWD' THEN 3 ELSE 2 END
      INTO STRICT currency_scale FROM finance_gl_books WHERE id = NEW.book_id;
    IF trunc(NEW.amount, currency_scale) = NEW.amount AND (parent.journal_kind <> 'opening' OR EXISTS (
      SELECT 1 FROM finance_gl_accounts a WHERE a.book_id = NEW.book_id AND a.id = NEW.account_id
        AND a.kind IN ('asset', 'liability', 'equity'))) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'invalid general ledger effect' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER finance_gl_account_guard BEFORE INSERT ON finance_gl_accounts
  FOR EACH ROW EXECUTE FUNCTION finance_gl_child_guard();
CREATE TRIGGER finance_gl_line_guard BEFORE INSERT ON finance_gl_lines
  FOR EACH ROW EXECUTE FUNCTION finance_gl_child_guard();
CREATE TRIGGER finance_gl_source_guard BEFORE INSERT ON finance_gl_sources
  FOR EACH ROW EXECUTE FUNCTION finance_gl_child_guard();

CREATE FUNCTION finance_gl_check_effect() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE line_count INTEGER; account_count INTEGER; balance NUMERIC;
BEGIN
  IF NEW.action = 'account' AND NOT EXISTS (SELECT 1 FROM finance_gl_accounts WHERE id = NEW.id) THEN
    RAISE EXCEPTION 'general ledger account missing' USING ERRCODE = '23514';
  END IF;
  IF NEW.action IN ('post', 'reverse') THEN
    SELECT count(*), count(DISTINCT account_id), sum(CASE side WHEN 'debit' THEN amount ELSE -amount END)
      INTO line_count, account_count, balance FROM finance_gl_lines WHERE operation_id = NEW.id;
    IF line_count < 2 OR account_count < 2 OR balance <> 0 THEN
      RAISE EXCEPTION 'unbalanced general ledger journal' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.action = 'reverse' AND EXISTS (
    SELECT 1 FROM (SELECT * FROM finance_gl_lines WHERE operation_id = NEW.reverses_id) original
    FULL JOIN (SELECT * FROM finance_gl_lines WHERE operation_id = NEW.id) reversal USING (position)
    WHERE reversal.account_id IS DISTINCT FROM original.account_id
      OR reversal.amount IS DISTINCT FROM original.amount OR reversal.side = original.side
  ) THEN RAISE EXCEPTION 'general ledger reversal must exactly invert its journal' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_gl_operation_effect AFTER INSERT ON finance_gl_operations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_gl_check_effect();

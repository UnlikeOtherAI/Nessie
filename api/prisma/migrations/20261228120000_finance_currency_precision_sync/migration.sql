-- Unify PostgreSQL currency precision enforcement with FINANCE_CURRENCY_PRECISION (finance-currencies-v2).
-- Previously finance_native_precision() only handled the 6 v1 currencies and returned NULL for
-- PLN, HUF, RON, DKK, SEK, and BGN, while cash/GL triggers and check constraints duplicated
-- inline CASE expressions. Route every SQL currency-scale check through finance_native_precision().

CREATE OR REPLACE FUNCTION public.finance_native_precision(currency text) RETURNS integer
    LANGUAGE sql IMMUTABLE STRICT
    AS $$
  SELECT CASE currency
    WHEN 'GBP' THEN 2 WHEN 'EUR' THEN 2 WHEN 'USD' THEN 2 WHEN 'CZK' THEN 2
    WHEN 'JPY' THEN 0 WHEN 'KWD' THEN 3
    WHEN 'PLN' THEN 2 WHEN 'HUF' THEN 2 WHEN 'RON' THEN 2 WHEN 'DKK' THEN 2
    WHEN 'SEK' THEN 2 WHEN 'BGN' THEN 2
  END $$;

CREATE OR REPLACE FUNCTION public.finance_book_currency_supported(code text) RETURNS boolean
    LANGUAGE sql IMMUTABLE STRICT
    AS $$
  SELECT public.finance_native_precision(code) IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.finance_gl_child_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
    SELECT public.finance_native_precision(currency)
      INTO STRICT currency_scale FROM finance_gl_books WHERE id = NEW.book_id;
    IF currency_scale IS NOT NULL AND trunc(NEW.amount, currency_scale) = NEW.amount
      AND (parent.journal_kind <> 'opening' OR EXISTS (
        SELECT 1 FROM finance_gl_accounts a WHERE a.book_id = NEW.book_id AND a.id = NEW.account_id
          AND a.kind IN ('asset', 'liability', 'equity'))) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'invalid general ledger effect' USING ERRCODE = '23514';
END $$;

CREATE OR REPLACE FUNCTION public.finance_cash_check_classification_head() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  evidence JSONB;
  posted_amount NUMERIC;
  transfer UUID;
  places INTEGER;
  matches_amount BOOLEAN;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.revision <> 1) OR (TG_OP = 'UPDATE' AND NEW.revision <> OLD.revision + 1) THEN
    RAISE EXCEPTION 'cash classification must advance by one revision' USING ERRCODE = '23514';
  END IF;
  SELECT snapshot INTO evidence FROM finance_cash_classification_revisions
    WHERE book_id = NEW.book_id AND entry_id = NEW.entry_id AND revision = NEW.revision;
  IF evidence IS NULL OR jsonb_typeof(evidence->'splits') IS DISTINCT FROM 'array'
    OR jsonb_typeof(evidence->'tags') IS DISTINCT FROM 'array' OR NEW.category_ids IS DISTINCT FROM ARRAY(
    SELECT (part->>'categoryId')::UUID FROM jsonb_array_elements(evidence->'splits') AS part
  ) OR NEW.tag_ids IS DISTINCT FROM ARRAY(
    SELECT (tag->>'id')::UUID FROM jsonb_array_elements(evidence->'tags') AS tag
  ) THEN
    RAISE EXCEPTION 'cash classification head requires matching revision evidence' USING ERRCODE = '23514';
  END IF;
  IF (SELECT count(*) FROM finance_cash_labels WHERE book_id = NEW.book_id AND label_group = 'category'
        AND id = ANY(NEW.category_ids)) <> cardinality(NEW.category_ids)
    OR (SELECT count(*) FROM finance_cash_labels WHERE book_id = NEW.book_id AND label_group = 'tag'
        AND id = ANY(NEW.tag_ids)) <> cardinality(NEW.tag_ids) THEN
    RAISE EXCEPTION 'cash classification requires labels from its own book' USING ERRCODE = '23514';
  END IF;
  IF cardinality(NEW.category_ids) > 0 THEN
    SELECT e.amount, e.transfer_key, public.finance_native_precision(a.currency)
      INTO posted_amount, transfer, places
      FROM finance_cash_entries e JOIN finance_cash_accounts a ON a.book_id = e.book_id AND a.id = e.account_id
      WHERE e.book_id = NEW.book_id AND e.id = NEW.entry_id;
    SELECT sum(amount) = posted_amount AND bool_and(sign(amount) = sign(posted_amount) AND scale(amount) = places)
      INTO matches_amount FROM (
        SELECT (part->>'amount')::NUMERIC AS amount FROM jsonb_array_elements(evidence->'splits') AS part
      ) AS amounts;
    IF transfer IS NOT NULL OR places IS NULL OR matches_amount IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'cash classification split must conserve the posted amount' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

ALTER TABLE public.finance_cash_accounts
  DROP CONSTRAINT IF EXISTS finance_cash_accounts_check,
  ADD CONSTRAINT finance_cash_accounts_check CHECK (
    public.finance_native_precision(currency::text) IS NOT NULL
    AND opening = round(opening, public.finance_native_precision(currency::text))
  );

ALTER TABLE public.finance_cash_receipts
  DROP CONSTRAINT IF EXISTS finance_cash_receipts_check1,
  ADD CONSTRAINT finance_cash_receipts_check1 CHECK (
    public.finance_native_precision(currency::text) IS NOT NULL
    AND amount = round(amount, public.finance_native_precision(currency::text))
  );

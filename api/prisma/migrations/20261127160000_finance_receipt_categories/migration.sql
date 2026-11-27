BEGIN;

ALTER TABLE finance_cash_receipts
  ADD COLUMN category_id uuid,
  ADD CONSTRAINT finance_cash_receipts_category_fkey FOREIGN KEY (book_id, category_id)
    REFERENCES finance_cash_labels (book_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- A category decision keeps the category it set and whether it was the suggested one.
ALTER TABLE finance_cash_receipt_changes ADD COLUMN category_decision jsonb;

-- Add the decision as one more arm of whatever the history's facts check allows
-- when this runs, so the rules for every other kind stay exactly as they were.
DO $$
DECLARE
  facts text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO STRICT facts FROM pg_constraint
    WHERE conrelid = 'finance_cash_receipt_changes'::regclass
      AND conname = 'finance_cash_receipt_changes_facts_check';
  EXECUTE format($check$
    ALTER TABLE finance_cash_receipt_changes
      DROP CONSTRAINT finance_cash_receipt_changes_facts_check,
      ADD CONSTRAINT finance_cash_receipt_changes_facts_check CHECK (
        (category_decision IS NULL AND (%s))
        OR (kind = 'categorised' AND category_decision IS NOT NULL
          AND jsonb_typeof(category_decision) = 'object' AND previous IS NULL AND reason IS NULL
          AND movement_link IS NULL AND actor_id IS NOT NULL)
      )
  $check$, facts);
END;
$$;

CREATE TABLE finance_cash_receipt_suggestions (
  book_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  input_hash varchar(64) NOT NULL,
  state text NOT NULL,
  category_id uuid,
  reason text,
  read_facts jsonb,
  provider text NOT NULL,
  model text NOT NULL,
  requested_by uuid NOT NULL,
  requested_at timestamptz(3) NOT NULL,
  CONSTRAINT finance_cash_receipt_suggestions_pkey PRIMARY KEY (book_id, receipt_id, input_hash),
  CONSTRAINT finance_cash_receipt_suggestions_receipt_fkey FOREIGN KEY (book_id, receipt_id)
    REFERENCES finance_cash_receipts (book_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT finance_cash_receipt_suggestions_category_fkey FOREIGN KEY (book_id, category_id)
    REFERENCES finance_cash_labels (book_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT finance_cash_receipt_suggestions_state_check CHECK (
    state IN ('running', 'suggested', 'no_match', 'unreadable', 'failed')
    AND (category_id IS NOT NULL) = (state = 'suggested')
    AND (reason IS NULL OR length(reason) BETWEEN 1 AND 400)
    AND (read_facts IS NULL OR (state IN ('suggested', 'no_match') AND jsonb_typeof(read_facts) = 'object'))
  )
);

COMMIT;

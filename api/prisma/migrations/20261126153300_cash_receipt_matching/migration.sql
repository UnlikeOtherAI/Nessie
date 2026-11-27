BEGIN;

ALTER TABLE finance_cash_receipts
  ADD COLUMN matched_existing boolean NOT NULL DEFAULT false,
  ADD COLUMN line_evidence jsonb,
  ADD COLUMN line_total numeric(21, 3),
  ADD CONSTRAINT finance_cash_receipts_line_evidence_check CHECK (
    (line_evidence IS NULL AND line_total IS NULL)
    OR (jsonb_typeof(line_evidence) = 'array' AND line_total IS NOT NULL AND line_total >= 0)
  ),
  ADD CONSTRAINT finance_cash_receipts_existing_match_check CHECK (NOT matched_existing OR voided_at IS NULL);

ALTER TABLE finance_cash_receipt_changes
  ADD COLUMN movement_link jsonb,
  ADD COLUMN actor_id uuid,
  DROP CONSTRAINT finance_cash_receipt_changes_facts_check,
  ADD CONSTRAINT finance_cash_receipt_changes_facts_check CHECK (
    (kind IN ('saved', 'posted') AND previous IS NULL AND reason IS NULL AND movement_link IS NULL AND actor_id IS NULL)
    OR (kind IN ('edited', 'lines') AND previous IS NOT NULL AND reason IS NULL AND movement_link IS NULL AND actor_id IS NULL)
    OR (kind = 'voided' AND previous IS NULL AND reason IS NOT NULL AND length(reason) BETWEEN 1 AND 500
      AND movement_link IS NULL AND actor_id IS NULL)
    OR (kind = 'matched' AND previous IS NULL AND reason IS NULL AND movement_link IS NOT NULL AND actor_id IS NOT NULL)
    OR (kind = 'detached' AND previous IS NULL AND reason IS NOT NULL AND length(reason) BETWEEN 1 AND 500
      AND movement_link IS NOT NULL AND actor_id IS NOT NULL)
  );

COMMIT;

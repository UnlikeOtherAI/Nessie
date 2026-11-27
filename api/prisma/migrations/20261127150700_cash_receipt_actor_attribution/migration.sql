BEGIN;

-- Existing unattributed events remain valid. The current writer records the actor on every event.
ALTER TABLE finance_cash_receipt_changes
  DROP CONSTRAINT finance_cash_receipt_changes_facts_check,
  ADD CONSTRAINT finance_cash_receipt_changes_facts_check CHECK (
    (kind IN ('saved', 'posted') AND previous IS NULL AND reason IS NULL AND movement_link IS NULL)
    OR (kind IN ('edited', 'lines') AND previous IS NOT NULL AND reason IS NULL AND movement_link IS NULL)
    OR (kind = 'voided' AND previous IS NULL AND reason IS NOT NULL AND length(reason) BETWEEN 1 AND 500
      AND movement_link IS NULL)
    OR (kind = 'matched' AND previous IS NULL AND reason IS NULL AND movement_link IS NOT NULL AND actor_id IS NOT NULL)
    OR (kind = 'detached' AND previous IS NULL AND reason IS NOT NULL AND length(reason) BETWEEN 1 AND 500
      AND movement_link IS NOT NULL AND actor_id IS NOT NULL)
  );

COMMIT;

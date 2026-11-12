ALTER TABLE automatic_membership_grants
  ADD COLUMN lease_token UUID,
  ADD COLUMN audit_intent JSONB,
  ADD COLUMN audit_delivered_at TIMESTAMP(3),
  ADD COLUMN reconciliation_id UUID;
CREATE INDEX automatic_membership_grants_reconciliation_id_outcome_idx
  ON automatic_membership_grants(reconciliation_id, outcome);
-- Historical grants have no new intent. Never claim or duplicate their audit delivery.
ALTER TABLE automatic_membership_reconciliations ADD COLUMN grant_receipt_baseline INTEGER NOT NULL DEFAULT 0;
UPDATE automatic_membership_reconciliations SET grant_receipt_baseline = granted;

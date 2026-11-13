-- Existing pending candidates lack revision evidence and cannot be enrolled.
-- A new signed offer must capture the current executor authorization revision.
ALTER TABLE executor_t3_execution_issuer_offers ADD COLUMN executor_revision INTEGER;

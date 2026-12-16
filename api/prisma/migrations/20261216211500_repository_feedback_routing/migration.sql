ALTER TABLE dev_ticket_writers
  ADD COLUMN feedback_checked_at TIMESTAMP(3),
  ADD COLUMN feedback_claim UUID,
  ADD COLUMN feedback_state JSONB;

CREATE INDEX dev_ticket_writers_feedback_due_idx
  ON dev_ticket_writers (feedback_checked_at, id)
  WHERE source = 't3' AND pr_number IS NOT NULL AND released_at IS NULL AND withdrawn_at IS NULL;

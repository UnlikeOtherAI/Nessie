CREATE TABLE "finance_employee_receipt_returns" (
  "submission_id" UUID NOT NULL REFERENCES "finance_employee_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL,
  "facts" JSONB NOT NULL,
  "submitted_at" TIMESTAMPTZ(3) NOT NULL,
  "reason" TEXT NOT NULL,
  "reviewer_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  PRIMARY KEY ("submission_id", "revision")
);

-- Capture the stored return even for a receipt returned before this migration
-- or resent by an older API process during a rolling deployment.
CREATE FUNCTION archive_employee_receipt_return() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "finance_employee_receipt_returns"
    ("submission_id", "revision", "facts", "submitted_at", "reason", "reviewer_id", "reviewed_at")
  VALUES (OLD.id, OLD.revision, OLD.facts, OLD.submitted_at, OLD.reason, OLD.reviewer_id, OLD.reviewed_at);
  RETURN NEW;
END;
$$;

CREATE TRIGGER archive_employee_receipt_return AFTER UPDATE OF state ON "finance_employee_receipts"
FOR EACH ROW WHEN (OLD.state = 'returned' AND NEW.state = 'sent')
EXECUTE FUNCTION archive_employee_receipt_return();

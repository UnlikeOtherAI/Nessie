BEGIN;
CREATE TABLE payroll_detail_requests (
  id UUID PRIMARY KEY,
  book_id UUID NOT NULL,
  employee_id UUID NOT NULL,
  requester_subject VARCHAR(160) NOT NULL,
  category VARCHAR(24) NOT NULL CHECK (category IN ('name', 'tax', 'other')),
  correction VARCHAR(500) NOT NULL CHECK (length(btrim(correction)) > 0),
  effective_on DATE,
  decline_reason VARCHAR(500),
  requested_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TIMESTAMP(3),
  resolved_by UUID,
  decision VARCHAR(24) CHECK (decision IN ('resolved', 'declined', 'withdrawn')),
  CONSTRAINT payroll_detail_requests_book_id_employee_id_fkey FOREIGN KEY (book_id, employee_id)
    REFERENCES payroll_employees(book_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT payroll_detail_requests_reason_check CHECK (
    (decision IS NOT DISTINCT FROM 'declined') = (decline_reason IS NOT NULL)
  ),
  CONSTRAINT payroll_detail_requests_outcome_check CHECK (
    (resolved_at IS NULL AND resolved_by IS NULL AND decision IS NULL)
    OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND decision IS NOT NULL)
  )
);
CREATE INDEX payroll_detail_requests_history_idx ON payroll_detail_requests (book_id, employee_id, requested_at DESC);
COMMIT;

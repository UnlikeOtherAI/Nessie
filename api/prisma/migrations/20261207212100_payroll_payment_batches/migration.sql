DROP INDEX payroll_one_payment_receipt_per_run;

CREATE INDEX payroll_payment_events_by_run
  ON payroll_mutations (book_id, result_id) WHERE action IN ('markPaid', 'undoPayment');

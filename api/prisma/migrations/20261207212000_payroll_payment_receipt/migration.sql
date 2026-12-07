CREATE UNIQUE INDEX payroll_one_payment_receipt_per_run
  ON payroll_mutations (book_id, result_id) WHERE action = 'markPaid';

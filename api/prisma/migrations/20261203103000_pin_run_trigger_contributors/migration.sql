ALTER TABLE independent_run_admission_receipts
  ADD COLUMN trigger_delivery_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[];

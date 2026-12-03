CREATE TABLE independent_run_admission_fence (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    cutoff timestamptz NOT NULL DEFAULT transaction_timestamp()
);

INSERT INTO independent_run_admission_fence DEFAULT VALUES;

CREATE TABLE independent_run_admission_receipts (
    run_id uuid PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE
);

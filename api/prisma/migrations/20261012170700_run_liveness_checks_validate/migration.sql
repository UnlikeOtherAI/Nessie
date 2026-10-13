-- Validate the two wait checks `20261012170200_run_liveness_columns` added NOT
-- VALID. They already bind every write; this proves the existing rows (whose
-- wait columns are all NULL) satisfy them, so the planner may rely on them.
-- VALIDATE CONSTRAINT scans `runs` under SHARE UPDATE EXCLUSIVE, which blocks
-- no reads or writes, and is unread by the previous release.
ALTER TABLE runs VALIDATE CONSTRAINT runs_wait_kind_check;
ALTER TABLE runs VALIDATE CONSTRAINT runs_wait_shape_check;

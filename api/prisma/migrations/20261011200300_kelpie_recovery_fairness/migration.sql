ALTER TABLE kelpie_jobs ADD COLUMN last_recovery_attempt_at timestamptz;
CREATE INDEX kelpie_jobs_last_recovery_attempt_at_finished_at_id_idx
  ON kelpie_jobs(last_recovery_attempt_at, finished_at, id);

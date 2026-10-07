ALTER TABLE run_checkpoints ADD COLUMN crash_state_archive BYTEA;
ALTER TABLE run_checkpoints ADD CONSTRAINT run_checkpoint_state_encoding_check
  CHECK (crash_state IS NULL OR crash_state_archive IS NULL);

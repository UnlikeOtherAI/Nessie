-- Availability of the actual cold source/writer graph, never retained readiness
-- or execution permission. Keep the retained runtime registry unchanged.
CREATE TABLE executor_t3_inspection_runtimes (
  executor_id UUID NOT NULL,
  environment_id TEXT NOT NULL,
  connection_epoch BIGINT NOT NULL CHECK (connection_epoch >= 0),
  runtime_generation TEXT NOT NULL CHECK (length(runtime_generation) BETWEEN 1 AND 512),
  source_revision TEXT NOT NULL CHECK (source_revision = '25bf84ab07f53f141c20239c63e383823a9d5ea0'),
  physical_root_key TEXT NOT NULL,
  capture_generation TEXT NOT NULL CHECK (length(capture_generation) BETWEEN 1 AND 512),
  expires_at TIMESTAMP(3) NOT NULL,
  PRIMARY KEY (executor_id, environment_id),
  FOREIGN KEY (executor_id, environment_id) REFERENCES executor_t3_environments(executor_id, environment_id)
    ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX executor_t3_inspection_runtimes_expiry_idx ON executor_t3_inspection_runtimes(expires_at);

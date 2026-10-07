CREATE TABLE run_worker_contexts (
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE, worker_key TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0), view JSONB,
  view_bytes INTEGER NOT NULL DEFAULT 0 CHECK(view_bytes >= 0),
  crash_state JSONB, crash_archive BYTEA,
  crash_bytes INTEGER NOT NULL DEFAULT 0 CHECK(crash_bytes >= 0),
  PRIMARY KEY(run_id,worker_key)
);
ALTER TABLE run_context_evidence ADD COLUMN context_key TEXT NOT NULL DEFAULT 'root';
ALTER TABLE run_context_evidence DROP CONSTRAINT run_context_evidence_run_id_content_hash_key;
CREATE UNIQUE INDEX run_context_evidence_run_context_hash ON run_context_evidence(run_id,context_key,content_hash);

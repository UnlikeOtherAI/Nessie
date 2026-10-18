CREATE TABLE executor_coding_session_sources (
  id UUID PRIMARY KEY,
  executor_id UUID NOT NULL REFERENCES executors(id) ON DELETE CASCADE ON UPDATE CASCADE,
  owner_key TEXT NOT NULL CHECK (owner_key ~ '^sha256:[0-9a-f]{64}$'),
  source_digest TEXT NOT NULL CHECK (source_digest ~ '^[0-9a-f]{64}$'),
  human_authority JSONB NOT NULL,
  proof_ids TEXT[] NOT NULL CHECK (cardinality(proof_ids) BETWEEN 1 AND 2),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT executor_coding_session_sources_scope_key UNIQUE (executor_id, owner_key, source_digest)
);
CREATE INDEX executor_coding_session_sources_proof_ids_idx ON executor_coding_session_sources USING GIN(proof_ids);
CREATE FUNCTION preserve_persistent_coding_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Persistent coding source is immutable';
END;
$$;
CREATE TRIGGER persistent_coding_source_immutable BEFORE UPDATE ON executor_coding_session_sources
FOR EACH ROW EXECUTE FUNCTION preserve_persistent_coding_source();

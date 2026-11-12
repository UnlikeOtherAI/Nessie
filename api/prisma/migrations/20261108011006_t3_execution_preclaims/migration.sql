-- Product-specific issuance evidence only. No original SQLite row or identity copy.
CREATE TABLE executor_t3_execution_preclaims (
  id CHAR(64) NOT NULL PRIMARY KEY,
  graph_id CHAR(64) NOT NULL REFERENCES executor_t3_execution_graphs(id) ON DELETE CASCADE ON UPDATE CASCADE,
  effect_id TEXT NOT NULL,
  attempt_count BIGINT NOT NULL,
  preparation_receipt JSONB NOT NULL,
  preparation_receipt_digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  observed_at TIMESTAMP(3) NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT t3_execution_preclaim_id CHECK (id ~ '^[a-f0-9]{64}$'),
  CONSTRAINT t3_execution_preclaim_effect CHECK (octet_length(effect_id) BETWEEN 1 AND 256 AND effect_id !~ '[[:cntrl:]]'),
  CONSTRAINT t3_execution_preclaim_attempt CHECK (attempt_count BETWEEN 0 AND 9007199254740990),
  CONSTRAINT t3_execution_preclaim_digest CHECK (preparation_receipt_digest ~ '^sha256:[a-f0-9]{64}$'),
  CONSTRAINT t3_execution_preclaim_window CHECK (expires_at > observed_at AND expires_at <= observed_at + INTERVAL '5 seconds')
);
CREATE UNIQUE INDEX t3_execution_preclaim_graph_effect_attempt_key
  ON executor_t3_execution_preclaims(graph_id, effect_id, attempt_count);
CREATE FUNCTION preserve_t3_execution_preclaim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM executor_t3_execution_graphs WHERE id = OLD.graph_id) THEN
      RAISE EXCEPTION 'T3 preclaim identity survives until its graph is removed' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'T3 preclaim evidence and admission are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_execution_preclaim_immutable BEFORE UPDATE OR DELETE ON executor_t3_execution_preclaims
  FOR EACH ROW EXECUTE FUNCTION preserve_t3_execution_preclaim();

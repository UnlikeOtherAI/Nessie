-- Product-only issuance evidence. Values remain in the protected service/graph.
-- Expiry never frees a graph's original environment slot for another read.
CREATE TABLE executor_t3_execution_secret_reads (
  id CHAR(64) NOT NULL,
  graph_id CHAR(64) NOT NULL,
  environment_index INTEGER NOT NULL,
  preparation_receipt JSONB NOT NULL,
  preparation_receipt_digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  observed_at TIMESTAMP(3) NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT executor_t3_execution_secret_reads_pkey PRIMARY KEY (id),
  CONSTRAINT executor_t3_execution_secret_reads_graph_id_fkey FOREIGN KEY (graph_id)
    REFERENCES executor_t3_execution_graphs(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT t3_execution_secret_read_id CHECK (id ~ '^[a-f0-9]{64}$'),
  CONSTRAINT t3_execution_secret_read_environment_index CHECK (environment_index BETWEEN 0 AND 255),
  CONSTRAINT t3_execution_secret_read_receipt_digest CHECK (preparation_receipt_digest ~ '^sha256:[a-f0-9]{64}$'),
  CONSTRAINT t3_execution_secret_read_window CHECK (
    expires_at > observed_at AND expires_at <= observed_at + INTERVAL '5 seconds')
);
CREATE UNIQUE INDEX t3_execution_secret_read_graph_slot_key
  ON executor_t3_execution_secret_reads(graph_id, environment_index);

CREATE FUNCTION preserve_t3_execution_secret_read() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM executor_t3_execution_graphs WHERE id = OLD.graph_id) THEN
      RAISE EXCEPTION 'T3 secret read identity survives until its graph is removed' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'T3 secret read evidence and admission are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_execution_secret_read_immutable BEFORE UPDATE OR DELETE ON executor_t3_execution_secret_reads
  FOR EACH ROW EXECUTE FUNCTION preserve_t3_execution_secret_read();

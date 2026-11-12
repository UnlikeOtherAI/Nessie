-- Immutable one-use complete shutdown-preparation issuance, never transcript/identity storage.
CREATE TABLE executor_t3_shutdown_preparations (
  id CHAR(64) NOT NULL PRIMARY KEY,
  graph_id CHAR(64) NOT NULL UNIQUE REFERENCES executor_t3_execution_graphs(id) ON DELETE CASCADE ON UPDATE CASCADE,
  preparation_receipt JSONB NOT NULL,
  preparation_receipt_digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  selection_at TIMESTAMP(3) NOT NULL,
  observed_at TIMESTAMP(3) NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT t3_shutdown_id CHECK (id ~ '^[a-f0-9]{64}$'),
  CONSTRAINT t3_shutdown_digest CHECK (preparation_receipt_digest ~ '^sha256:[a-f0-9]{64}$'),
  CONSTRAINT t3_shutdown_window CHECK (observed_at >= selection_at AND expires_at > observed_at
    AND expires_at <= selection_at + INTERVAL '5 seconds')
);
CREATE FUNCTION preserve_t3_shutdown_preparation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM executor_t3_execution_graphs WHERE id = OLD.graph_id) THEN
      RAISE EXCEPTION 'T3 shutdown preparation survives until its graph is removed' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'T3 shutdown evidence and admission are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_shutdown_immutable BEFORE UPDATE OR DELETE ON executor_t3_shutdown_preparations
  FOR EACH ROW EXECUTE FUNCTION preserve_t3_shutdown_preparation();

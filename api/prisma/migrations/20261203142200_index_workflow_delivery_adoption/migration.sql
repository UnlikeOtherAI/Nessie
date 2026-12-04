CREATE INDEX CONCURRENTLY workflow_runs_trigger_delivery_id_idx
  ON workflow_runs (trigger_delivery_id);

CREATE INDEX CONCURRENTLY runs_drained_trigger_delivery_ids_idx
  ON runs USING GIN (drained_trigger_delivery_ids);

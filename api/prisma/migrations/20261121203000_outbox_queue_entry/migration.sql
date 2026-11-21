ALTER TABLE outbox_items ADD COLUMN queue_entered_at timestamp(3);
ALTER TABLE outbox_items ALTER COLUMN queue_entered_at SET DEFAULT CURRENT_TIMESTAMP;

CREATE FUNCTION outbox_stamp_queue_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.queue_entered_at := clock_timestamp();
  ELSIF NEW.queue_entered_at IS NULL THEN
    NEW.queue_entered_at := greatest(NEW.created_at, NEW.sent_at, NEW.skipped_at, NEW.sent_back_at,
      NEW.rewritten_at, NEW.claimed_at, NEW.failed_at);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_stamp_queue_entry BEFORE UPDATE ON outbox_items
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR NEW.queue_entered_at IS NULL)
  EXECUTE FUNCTION outbox_stamp_queue_entry();
ALTER TABLE outbox_items ADD CONSTRAINT outbox_queue_entry_present CHECK (queue_entered_at IS NOT NULL) NOT VALID;

-- The separate top-level CALL commits each batch so row locks never span the table.
CREATE PROCEDURE backfill_outbox_queue_entries() LANGUAGE plpgsql AS $$
DECLARE last_id uuid; end_id uuid;
BEGIN
  LOOP
    WITH batch AS MATERIALIZED (
      SELECT id FROM outbox_items WHERE queue_entered_at IS NULL AND (last_id IS NULL OR id > last_id)
      ORDER BY id LIMIT 2000
    ), filled AS (
      UPDATE outbox_items i SET queue_entered_at = greatest(i.created_at, i.sent_at, i.skipped_at, i.sent_back_at,
        i.rewritten_at, i.claimed_at, i.failed_at)
      FROM batch WHERE i.id = batch.id AND i.queue_entered_at IS NULL
    )
    SELECT id INTO end_id FROM batch ORDER BY id DESC LIMIT 1;
    EXIT WHEN end_id IS NULL;
    last_id := end_id;
    COMMIT;
  END LOOP;
END $$;

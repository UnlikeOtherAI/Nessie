ALTER TABLE outbox_items ALTER COLUMN queue_entered_at SET NOT NULL;
ALTER TABLE outbox_items DROP CONSTRAINT outbox_queue_entry_present;
DROP PROCEDURE backfill_outbox_queue_entries();

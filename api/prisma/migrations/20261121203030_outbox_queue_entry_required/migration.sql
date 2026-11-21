-- The validated presence constraint already enforces the required value.
-- Keep it through the rolling upgrade; old writers omit the column.
DROP PROCEDURE backfill_outbox_queue_entries();

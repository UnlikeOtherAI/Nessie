BEGIN;
SET LOCAL lock_timeout = '5s';

-- Nullable, no default/backfill: old writers retain uncertain routing and the
-- existing replay log is not rewritten. Deploy before the new reader/writer.
ALTER TABLE realtime_events ADD COLUMN delivery_routing JSONB;

COMMIT;

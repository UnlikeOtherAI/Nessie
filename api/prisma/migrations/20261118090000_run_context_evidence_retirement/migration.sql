SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- A run past its evidence allowance retires its oldest originals instead of
-- failing (docs/standards/working-context.md). A retired row keeps its id,
-- content hash and source receipts; only the payload goes. Nullable with no
-- default, so this is a catalogue-only change on existing rows.
ALTER TABLE "run_context_evidence" ADD COLUMN "retired_at" TIMESTAMP(3);

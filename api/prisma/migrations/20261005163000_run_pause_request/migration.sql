-- Cooperative pause beside cooperative cancel: POST /api/runs/:id/pause stamps
-- the flag on a running run, and the agentic loop stops at its next boundary
-- with a checkpoint that Continue or a reply resumes. Expand-only: the
-- previous release neither reads nor writes these columns.

ALTER TABLE "runs"
  ADD COLUMN "pause_requested_at" TIMESTAMP(3),
  ADD COLUMN "pause_requested_by_user_id" UUID;

ALTER TABLE "runs"
  ADD CONSTRAINT "runs_pause_requested_by_user_id_fkey"
    FOREIGN KEY ("pause_requested_by_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

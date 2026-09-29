-- Run preparation (docs/plans/2026-09-29-prepared-runs/run-preparation.md):
-- the run's final active tool set as its outcome, and one record per run of
-- what preparation decided before the first model call. Additive only: a
-- worker from before this build writes neither and reads neither.

-- 1. The sticky tool set the next run in the same conversation restores.
ALTER TABLE "runs" ADD COLUMN "active_tool_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- 2. The preparation record, the side-table shape of `run_core_document_snapshots`.
CREATE TABLE "run_preparations" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "record" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "run_preparations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "run_preparations_run_id_key" ON "run_preparations"("run_id");

ALTER TABLE "run_preparations" ADD CONSTRAINT "run_preparations_run_id_fkey"
    FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

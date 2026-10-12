-- Steering a working run, readers first
-- (docs/plans/2026-10-12-steering-window-and-interface.md, slice 2).
--
-- Expand-only: the previous release neither reads nor writes any of this, and
-- nothing in this release writes a `message` chunk or a steering input. A
-- thought-log reader parses a chunk's kind against the kinds it knows, so an
-- older replica would fail on a `message` row during a blue-green overlap; the
-- readers therefore ship one release before the first writer
-- (docs/standards/horizontal-scaling/storage-and-realtime.md).
--
-- The new enum value is not used by any statement below, so adding it inside
-- the migration's transaction is safe.

ALTER TYPE "RunThinkingChunkKind" ADD VALUE 'message';

-- App-enforced pointer, like `tool_call_id`: the chat message a `message`
-- chunk is a copy of. No foreign key — a deleted message leaves the copy.
ALTER TABLE "run_thinking_chunks" ADD COLUMN "message_id" UUID;

-- Who this run takes steers from mid-run, written in the claim that marks it
-- running; null for every run that takes nothing.
ALTER TABLE "runs" ADD COLUMN "steering_requester_user_id" UUID;

ALTER TABLE "runs"
  ADD CONSTRAINT "runs_steering_requester_user_id_fkey"
    FOREIGN KEY ("steering_requester_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "RunSteeringInputDropReason" AS ENUM ('finished', 'stopped', 'paused', 'suspended');

-- A thought steer, kept with its outcome and never deleted: taken (with the
-- chunk it was read as) or dropped (with why), never both.
CREATE TABLE "run_steering_inputs" (
  "id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "taken_at" TIMESTAMP(3),
  "chunk_id" BIGINT,
  "dropped_at" TIMESTAMP(3),
  "drop_reason" "RunSteeringInputDropReason",

  CONSTRAINT "run_steering_inputs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "run_steering_inputs_one_outcome"
    CHECK ("taken_at" IS NULL OR "dropped_at" IS NULL),
  CONSTRAINT "run_steering_inputs_run_id_fkey"
    FOREIGN KEY ("run_id") REFERENCES "runs"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "run_steering_inputs_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "run_steering_inputs_run_id_created_at_idx"
  ON "run_steering_inputs"("run_id", "created_at");

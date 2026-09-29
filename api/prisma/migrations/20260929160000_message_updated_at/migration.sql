-- `messages.updated_at`: the one revision every Prisma write moves, which the
-- conversation context checkpoint reads as its source revision
-- (docs/plans/2026-09-29-prepared-runs/conversation-checkpoint.md). Additive:
-- nothing reads it yet, and the previous build's client inserts without it,
-- which the default covers.
--
-- Backfilled from what the row already records: its creation, the last edit a
-- person made and its deletion, whichever is latest. Rows nobody touched keep
-- their creation instant rather than the migration's clock, so the column
-- means the same thing on old rows as on new ones.
ALTER TABLE "messages" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "messages"
SET "updated_at" = GREATEST(
  "created_at",
  COALESCE("edited_at", "created_at"),
  COALESCE("deleted_at", "created_at")
);

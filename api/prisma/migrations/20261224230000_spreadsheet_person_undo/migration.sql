-- A person editing from an app without a spreadsheet engine sends typed
-- changes, and the server keeps the engine's own inverse of each so that person
-- can take it back. Null on every other batch: a browser holds its own history.

SET lock_timeout = '5s';

ALTER TABLE "spreadsheet_op_batches"
  ADD COLUMN "undo_kind" TEXT,
  ADD COLUMN "undo_of_seq" BIGINT,
  ADD COLUMN "undo_diffs" BYTEA;

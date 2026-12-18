CREATE TYPE "ExecutorFolderSyncPartState" AS ENUM ('pending', 'selected', 'retired');

CREATE TABLE "executor_folder_sync_part_attempts" (
  "id" UUID NOT NULL,
  "upload_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "upload_key" TEXT NOT NULL,
  "part_number" INTEGER NOT NULL,
  "state" "ExecutorFolderSyncPartState" NOT NULL DEFAULT 'pending',
  "put_settled" BOOLEAN NOT NULL DEFAULT false,
  "cleanup_at" TIMESTAMP(3),
  CONSTRAINT "executor_folder_sync_part_attempts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "executor_folder_sync_part_attempts_upload_id_state_idx"
  ON "executor_folder_sync_part_attempts" ("upload_id", "state");
CREATE INDEX "executor_folder_sync_part_attempts_cleanup_at_idx"
  ON "executor_folder_sync_part_attempts" ("cleanup_at");

ALTER TABLE "executor_folder_sync_uploads" ADD COLUMN "has_legacy_parts" BOOLEAN NOT NULL DEFAULT false;

-- Resuming clients resend the parts whose legacy keys had no immutable attempt.
UPDATE "executor_folder_sync_uploads"
SET "parts_received" = ARRAY[]::INTEGER[], "part_digests" = '{}'::JSONB, "has_legacy_parts" = true
WHERE "completed_at" IS NULL AND "storage_key" IS NOT NULL;

CREATE TABLE "executor_folder_sync_staged_files" (
    "attachment_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "due_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "executor_folder_sync_staged_files_pkey" PRIMARY KEY ("attachment_id"),
    CONSTRAINT "executor_folder_sync_staged_files_attachment_id_fkey"
      FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "executor_folder_sync_staged_files_due_at_idx" ON "executor_folder_sync_staged_files"("due_at");

ALTER TABLE "dev_thread_links" ADD COLUMN "organize_state" JSONB;

ALTER TABLE "executor_t3_session_feeds"
  ADD COLUMN "organize_id" UUID,
  ADD COLUMN "organize_expires_at" TIMESTAMP(3),
  ADD COLUMN "organize_request" TEXT,
  ADD COLUMN "organize_result" TEXT;

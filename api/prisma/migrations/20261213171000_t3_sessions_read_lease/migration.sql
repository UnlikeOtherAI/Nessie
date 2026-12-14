ALTER TABLE "executor_t3_session_feeds" ADD COLUMN "requested_until" TIMESTAMP(3);
ALTER TABLE "executors" ADD COLUMN "t3_sessions_service_only" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "executor_t3_session_feeds" (
  "executor_id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "key" UUID NOT NULL,
  "digest" TEXT,
  "ciphertext" TEXT,
  CONSTRAINT "executor_t3_session_feeds_pkey" PRIMARY KEY ("executor_id"),
  CONSTRAINT "executor_t3_session_feeds_executor_id_fkey" FOREIGN KEY ("executor_id")
    REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

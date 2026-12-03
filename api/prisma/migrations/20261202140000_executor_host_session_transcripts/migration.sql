ALTER TABLE "executor_host_sessions"
    ADD COLUMN "transcript_cursor" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "transcript_published_at" TIMESTAMP(3),
    ADD COLUMN "transcript_summary" JSONB;

CREATE TABLE "executor_host_session_events" (
    "executor_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL CHECK ("seq" > 0),
    "ciphertext" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "executor_host_session_events_pkey" PRIMARY KEY ("executor_id", "session_id", "seq"),
    CONSTRAINT "executor_host_session_events_executor_id_session_id_fkey" FOREIGN KEY ("executor_id", "session_id")
        REFERENCES "executor_host_sessions" ("executor_id", "session_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "executor_host_session_events_expires_at_idx" ON "executor_host_session_events" ("expires_at");

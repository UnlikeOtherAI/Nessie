ALTER TABLE "executor_host_sessions" ADD COLUMN "reason" TEXT, ADD COLUMN "exit_code" INTEGER;

CREATE TABLE "executor_terminal_watches" (
    "id" UUID NOT NULL,
    "executor_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "owner_key" TEXT NOT NULL,
    "origin_run_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "executor_terminal_watches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "executor_terminal_watches_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "executor_terminal_watches_origin_run_id_fkey" FOREIGN KEY ("origin_run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "executor_terminal_watches_executor_id_session_id_key" ON "executor_terminal_watches"("executor_id", "session_id");
CREATE INDEX "executor_terminal_watches_origin_run_id_idx" ON "executor_terminal_watches"("origin_run_id");

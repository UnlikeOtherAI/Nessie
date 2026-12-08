CREATE TABLE "dev_session_slots" (
  "command_id" UUID PRIMARY KEY REFERENCES "executor_commands"("id") ON DELETE CASCADE,
  "executor_id" UUID NOT NULL REFERENCES "executors"("id") ON DELETE CASCADE,
  "session_id" TEXT
);
CREATE INDEX "dev_session_slots_executor_id_idx" ON "dev_session_slots"("executor_id");

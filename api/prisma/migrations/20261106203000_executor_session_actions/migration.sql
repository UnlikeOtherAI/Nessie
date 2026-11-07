CREATE TABLE "executor_session_actions" (
  "id" UUID NOT NULL PRIMARY KEY,
  "executor_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "origin" JSONB NOT NULL,
  "kind" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "payload_ciphertext" TEXT,
  "state" TEXT NOT NULL DEFAULT 'pending',
  "code" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "executor_session_actions_session_fkey" FOREIGN KEY ("executor_id", "session_id") REFERENCES "executor_host_sessions"("executor_id", "session_id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "executor_session_actions_executor_id_state_expires_at_idx" ON "executor_session_actions"("executor_id", "state", "expires_at");

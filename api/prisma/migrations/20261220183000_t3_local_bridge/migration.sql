ALTER TABLE "executors"
  ADD COLUMN "t3_local_bridge_observed_at" TIMESTAMP(3),
  ADD COLUMN "t3_local_bridge_environment_id" TEXT;

CREATE TABLE "executor_t3_local_bridge_exchanges" (
  "id" UUID PRIMARY KEY,
  "executor_id" UUID NOT NULL REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "epoch" BIGINT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "request_ciphertext" TEXT NOT NULL,
  "delivered" BOOLEAN NOT NULL DEFAULT false,
  "response_ciphertext" TEXT
);
CREATE INDEX "executor_t3_local_bridge_exchanges_executor_id_expires_at_idx"
  ON "executor_t3_local_bridge_exchanges"("executor_id", "expires_at");
CREATE INDEX "executor_t3_local_bridge_exchanges_expires_at_idx"
  ON "executor_t3_local_bridge_exchanges"("expires_at");

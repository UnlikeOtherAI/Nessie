ALTER TABLE "executors" ADD COLUMN "monitor_ciphertext" TEXT, ADD COLUMN "monitor_observed_at" TIMESTAMP(3);
ALTER TABLE "executor_host_sessions" ADD COLUMN "inventory_id" UUID, ADD COLUMN "inventory_observed_at" TIMESTAMP(3);

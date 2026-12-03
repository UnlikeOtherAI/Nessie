ALTER TABLE "runs"
    ADD COLUMN "drained_message_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    ADD COLUMN "drained_trigger_delivery_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

ALTER TABLE "runs" ADD COLUMN "launch_parent_run_id" UUID;
ALTER TABLE "run_thread_pending_messages" ADD COLUMN "launch_parent_run_id" UUID;

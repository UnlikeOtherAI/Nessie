ALTER TABLE "executor_coding_session_close_requests"
    ADD COLUMN "last_offered_at" TIMESTAMP(3),
    ADD COLUMN "confirming_at" TIMESTAMP(3),
    ADD COLUMN "last_observed_open_at" TIMESTAMP(3);

CREATE TABLE "executor_coding_close_inventories" (
    "executor_id" UUID PRIMARY KEY REFERENCES "executors"("id") ON DELETE CASCADE,
    "connection_epoch" BIGINT NOT NULL,
    "inventory_id" UUID NOT NULL,
    "observed_at" TIMESTAMP(3) NOT NULL,
    "previous_at" TIMESTAMP(3),
    "received_rows" INTEGER NOT NULL,
    "confirmed_after" TIMESTAMP(3)
);

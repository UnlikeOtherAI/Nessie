-- Prior confirmations could originate from a partial registry scan and cannot be carried forward.
ALTER TABLE "executor_coding_close_inventories" ADD COLUMN "scan_confirmed_after" TIMESTAMP(3);

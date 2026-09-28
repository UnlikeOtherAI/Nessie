-- Fence a shared endpoint's provider read and checkpoint across workers and
-- manual refreshes without holding a database transaction over network IO.
ALTER TABLE "comms_endpoints"
  ADD COLUMN "sync_claim_id" UUID,
  ADD COLUMN "sync_lease_until" TIMESTAMP(3);

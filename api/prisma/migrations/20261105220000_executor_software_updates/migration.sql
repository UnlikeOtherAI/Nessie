ALTER TABLE "executors"
  ADD COLUMN "software_status" JSONB,
  ADD COLUMN "software_observed_at" TIMESTAMPTZ,
  ADD COLUMN "software_connection_epoch" BIGINT,
  ADD COLUMN "software_update_request" JSONB;

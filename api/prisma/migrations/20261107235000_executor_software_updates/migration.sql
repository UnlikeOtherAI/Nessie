-- Older executors retain NULL until their first signed software report.
ALTER TABLE "executors"
  ADD COLUMN "software" JSONB,
  ADD COLUMN "software_observed_at" TIMESTAMP(3),
  ADD COLUMN "software_update_request" JSONB;

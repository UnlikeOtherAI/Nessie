-- Keep receive-side authority and provider health separate from sender cutover.
CREATE TYPE "CommsEndpointSyncHealth" AS ENUM (
  'not_synced', 'healthy', 'monitor_needs_reauthorization',
  'provider_needs_reauthorization', 'temporarily_unavailable'
);

ALTER TABLE "comms_endpoints"
  ADD COLUMN "sync_health_code" "CommsEndpointSyncHealth" NOT NULL DEFAULT 'not_synced',
  ADD COLUMN "last_sync_attempt_at" TIMESTAMP(3);

UPDATE "comms_endpoints"
SET "sync_health_code" = 'healthy', "last_sync_attempt_at" = "last_synced_at"
WHERE "last_synced_at" IS NOT NULL;

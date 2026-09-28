-- Keep automatic receive continuation separate from explicit history import.
ALTER TYPE "CommsEndpointSyncHealth" ADD VALUE 'catching_up';
ALTER TABLE "comms_endpoints" ADD COLUMN "live_cursor" TEXT;

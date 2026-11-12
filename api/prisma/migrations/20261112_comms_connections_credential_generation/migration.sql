ALTER TABLE "comms_connection_credentials"
  ADD COLUMN "generation" UUID NOT NULL DEFAULT gen_random_uuid();

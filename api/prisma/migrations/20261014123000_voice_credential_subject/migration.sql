-- Capture original provisioning provenance; never manufacture it from an
-- account link whose active team or credential epoch may have changed.
ALTER TABLE "voice_device_credentials" ADD COLUMN "uoa_identity" JSONB;

-- Provenance belongs to the originating delegation, never a later account-link session.
ALTER TABLE "device_tokens" ADD COLUMN "uoa_identity" JSONB;
ALTER TABLE "web_push_subscriptions" ADD COLUMN "uoa_identity" JSONB;
ALTER TABLE "executors" ADD COLUMN "pairing_uoa_identity" JSONB;
ALTER TABLE "executor_personal_inference_delegations" ADD COLUMN "uoa_identity" JSONB;
ALTER TABLE "voice_sessions" ADD COLUMN "uoa_assurance_credential_id" UUID;

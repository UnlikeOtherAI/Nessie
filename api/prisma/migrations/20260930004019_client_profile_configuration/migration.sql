-- Configuration references and recovery receipts only; CRM records and definitions remain upstream.
ALTER TABLE "comms_crm_authorities"
  ADD COLUMN "profile_model" JSONB,
  ADD COLUMN "profile_setup" JSONB;

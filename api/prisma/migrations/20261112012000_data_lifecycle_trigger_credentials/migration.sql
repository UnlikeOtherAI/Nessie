ALTER TABLE agent_triggers ADD COLUMN signing_secret_ciphertext TEXT;
ALTER TABLE agent_triggers ADD CONSTRAINT agent_trigger_one_signing_secret
  CHECK (signing_secret IS NULL OR signing_secret_ciphertext IS NULL);
-- Run migrate-trigger-signing-secrets.mjs with old writers stopped before resuming intake.

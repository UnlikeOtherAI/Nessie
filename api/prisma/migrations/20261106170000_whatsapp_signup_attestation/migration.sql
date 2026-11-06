ALTER TABLE comms_whatsapp_connect_sessions ADD COLUMN meta_proof_hash TEXT;
CREATE UNIQUE INDEX comms_whatsapp_connect_sessions_meta_proof_hash_key
  ON comms_whatsapp_connect_sessions(meta_proof_hash);
ALTER TABLE comms_whatsapp_connect_sessions ADD CONSTRAINT comms_whatsapp_signup_proof_shape
  CHECK (meta_proof_hash IS NULL OR meta_proof_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE comms_whatsapp_connect_sessions ADD CONSTRAINT comms_whatsapp_signup_authorized_proof
  CHECK (state NOT IN ('authorized', 'registering') OR meta_proof_hash IS NOT NULL);

CREATE FUNCTION protect_comms_whatsapp_proof() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.meta_proof_hash IS NOT NULL AND NEW.meta_proof_hash IS DISTINCT FROM OLD.meta_proof_hash THEN
    RAISE EXCEPTION 'WhatsApp signup proof is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER comms_whatsapp_signup_proof BEFORE UPDATE ON comms_whatsapp_connect_sessions
  FOR EACH ROW EXECUTE FUNCTION protect_comms_whatsapp_proof();

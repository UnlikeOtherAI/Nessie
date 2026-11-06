ALTER TABLE comms_whatsapp_connect_sessions ADD COLUMN meta_display_name TEXT;
ALTER TABLE comms_whatsapp_connect_sessions ADD CONSTRAINT comms_whatsapp_signup_display_name
  CHECK ((state NOT IN ('authorized', 'registering') AND meta_proof_hash IS NULL)
    OR (meta_display_name IS NOT NULL AND length(btrim(meta_display_name)) BETWEEN 1 AND 256));
CREATE FUNCTION protect_comms_whatsapp_display_name() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.meta_display_name IS NOT NULL AND NEW.meta_display_name IS DISTINCT FROM OLD.meta_display_name THEN
    RAISE EXCEPTION 'WhatsApp provider display name is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER comms_whatsapp_signup_display_name BEFORE UPDATE ON comms_whatsapp_connect_sessions
  FOR EACH ROW EXECUTE FUNCTION protect_comms_whatsapp_display_name();

-- Capture future explicit source authorizations; never infer a legacy user's login.
ALTER TABLE newsletter_campaigns ADD COLUMN send_actor_context jsonb;
ALTER TABLE newsletter_subscriber_alert_preferences ADD COLUMN actor_context jsonb;

CREATE FUNCTION protect_newsletter_send_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND NEW.send_actor_context IS DISTINCT FROM OLD.send_actor_context
     AND NOT (NEW.status = 'draft' AND NEW.send_actor_context IS NULL) THEN
    RAISE EXCEPTION 'An admitted newsletter retains its original sending authority';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER newsletter_send_authority_immutable BEFORE UPDATE ON newsletter_campaigns
FOR EACH ROW EXECUTE FUNCTION protect_newsletter_send_authority();


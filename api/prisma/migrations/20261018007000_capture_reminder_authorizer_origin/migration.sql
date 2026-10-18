ALTER TABLE "agent_reminders" ADD COLUMN "authorization_origin" JSONB;

CREATE FUNCTION preserve_reminder_authorization_origin() RETURNS trigger AS $$
BEGIN
  IF NEW.authorization_origin IS DISTINCT FROM OLD.authorization_origin THEN
    RAISE EXCEPTION 'Reminder authorization origin is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER reminder_authorization_origin_immutable
BEFORE UPDATE ON "agent_reminders"
FOR EACH ROW EXECUTE FUNCTION preserve_reminder_authorization_origin();

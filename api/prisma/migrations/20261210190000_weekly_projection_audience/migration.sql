-- A change of room visibility ends the grant, including a round trip back to private.
CREATE FUNCTION retire_weekly_projection_audience() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE weekly_projection_grants SET withdrawn_at = clock_timestamp()
    WHERE channel_id = NEW.id AND withdrawn_at IS NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER retire_weekly_projection_audience AFTER UPDATE OF visibility, team_id, organization_id ON channels
  FOR EACH ROW WHEN ((OLD.visibility, OLD.team_id, OLD.organization_id)
    IS DISTINCT FROM (NEW.visibility, NEW.team_id, NEW.organization_id))
  EXECUTE FUNCTION retire_weekly_projection_audience();

-- Consent may be withdrawn once. A different scope requires a new row.
CREATE FUNCTION enforce_weekly_projection_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL OR
    (to_jsonb(NEW) - 'withdrawn_at') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at') THEN
    RAISE EXCEPTION 'Weekly projection consent is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER enforce_weekly_projection_history BEFORE UPDATE ON weekly_projection_grants
  FOR EACH ROW EXECUTE FUNCTION enforce_weekly_projection_history();
CREATE INDEX weekly_projection_active_channel_idx ON weekly_projection_grants(channel_id) WHERE withdrawn_at IS NULL;

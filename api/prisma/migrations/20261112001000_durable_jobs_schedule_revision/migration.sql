ALTER TABLE agent_triggers ADD COLUMN schedule_revision integer NOT NULL DEFAULT 0;

-- Configuration/ownership changes invalidate captured work through every writer.
-- Normal cadence settlement changes next_run_at without invalidating a delivery retry.
CREATE FUNCTION fence_scheduled_trigger_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.type IN ('scheduled', 'interval') AND (
    NEW.config IS DISTINCT FROM OLD.config OR NEW.enabled IS DISTINCT FROM OLD.enabled
    OR NEW.target_channel_id IS DISTINCT FROM OLD.target_channel_id
    OR NEW.target_thread_id IS DISTINCT FROM OLD.target_thread_id
    OR NEW.agent_id IS DISTINCT FROM OLD.agent_id
    OR NEW.schedule_revision IS DISTINCT FROM OLD.schedule_revision
  ) THEN
    NEW.schedule_revision := GREATEST(NEW.schedule_revision, OLD.schedule_revision + 1);
    NEW.scheduler_claim_id := NULL;
    NEW.scheduler_claimed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_triggers_schedule_revision BEFORE UPDATE ON agent_triggers
FOR EACH ROW EXECUTE FUNCTION fence_scheduled_trigger_revision();

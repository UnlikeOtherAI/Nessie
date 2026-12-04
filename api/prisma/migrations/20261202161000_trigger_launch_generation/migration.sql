-- Fixed width keeps the database order lossless in JSON and JavaScript.
CREATE SEQUENCE trigger_launch_order_seq;
CREATE FUNCTION next_trigger_launch_revision() RETURNS text
LANGUAGE sql VOLATILE AS $$ SELECT lpad(nextval('trigger_launch_order_seq')::text, 20, '0') $$;

-- Both sides of a pre-migration admission begin in generation zero.
ALTER TABLE agent_triggers ADD COLUMN launch_revision text COLLATE "C" NOT NULL DEFAULT '00000000000000000000';
ALTER TABLE agent_triggers ALTER COLUMN launch_revision SET DEFAULT next_trigger_launch_revision();
ALTER TABLE agent_trigger_deliveries ADD COLUMN launch_revision text COLLATE "C" NOT NULL DEFAULT '00000000000000000000';
ALTER TABLE agent_trigger_deliveries ALTER COLUMN launch_revision SET DEFAULT '';

CREATE FUNCTION advance_trigger_launch_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.enabled, NEW.config, NEW.agent_id, NEW.workflow_installation_id, NEW.target_channel_id,
      NEW.target_thread_id, NEW.personal_inference_authorization_revision, NEW.signing_secret,
      NEW.type, NEW.event_name, NEW.scope_kind, NEW.scope_ref, NEW.scope_board_id, NEW.scope_project_id)
     IS DISTINCT FROM
     ROW(OLD.enabled, OLD.config, OLD.agent_id, OLD.workflow_installation_id, OLD.target_channel_id,
      OLD.target_thread_id, OLD.personal_inference_authorization_revision, OLD.signing_secret,
      OLD.type, OLD.event_name, OLD.scope_kind, OLD.scope_ref, OLD.scope_board_id, OLD.scope_project_id)
     OR (NEW.status IS DISTINCT FROM OLD.status AND NOT (
       OLD.scheduler_claim_id IS NOT NULL AND NEW.scheduler_claim_id IS NULL AND NEW.next_run_at IS NULL
       AND NEW.type IN ('scheduled','interval') AND NEW.enabled AND OLD.status = 'active' AND NEW.status = 'paused'
     )) THEN
    NEW.launch_revision := next_trigger_launch_revision();
  ELSE
    NEW.launch_revision := OLD.launch_revision;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER advance_trigger_launch_revision BEFORE UPDATE ON agent_triggers
FOR EACH ROW EXECUTE FUNCTION advance_trigger_launch_revision();

CREATE FUNCTION capture_delivery_launch_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.launch_revision := OLD.launch_revision;
  ELSIF NEW.launch_revision = '' THEN
    SELECT launch_revision INTO NEW.launch_revision FROM agent_triggers WHERE id = NEW.trigger_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER capture_delivery_launch_revision BEFORE INSERT OR UPDATE OF launch_revision ON agent_trigger_deliveries
FOR EACH ROW EXECUTE FUNCTION capture_delivery_launch_revision();

-- Assign a database-ordered intake position even for old producers during the upgrade.
CREATE FUNCTION capture_trigger_event_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.payload := NEW.payload || jsonb_build_object('eventPosition', next_trigger_launch_revision());
  RETURN NEW;
END $$;
CREATE TRIGGER capture_trigger_event_position BEFORE INSERT ON queue_jobs
FOR EACH ROW WHEN (NEW.topic IN ('trigger.event.dispatch', 'trigger.webhook.dispatch'))
EXECUTE FUNCTION capture_trigger_event_position();

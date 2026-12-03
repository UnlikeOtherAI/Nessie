ALTER TABLE agent_triggers ADD COLUMN admitted_mailbox_id uuid;
CREATE UNIQUE INDEX agent_triggers_admitted_mailbox_id_key ON agent_triggers(admitted_mailbox_id);
ALTER TABLE agent_triggers ADD CONSTRAINT agent_triggers_admitted_mailbox_id_fkey
  FOREIGN KEY (admitted_mailbox_id) REFERENCES agent_mailboxes(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- Use the same lifecycle for existing mailboxes, new addresses and retirement.
CREATE FUNCTION sync_agent_mail_admitted_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  enabled_now boolean := NEW.enabled AND NEW.status = 'active'
    AND NEW.retired_at IS NULL AND NEW.deleted_at IS NULL;
  standing_id uuid;
BEGIN
  INSERT INTO agent_triggers (id, admitted_mailbox_id, agent_id, type, enabled, status,
    name, target_channel_id, updated_at)
  VALUES (gen_random_uuid(), NEW.id, NEW.agent_id, 'event', enabled_now,
    CASE WHEN enabled_now THEN 'active'::"AgentTriggerStatus" ELSE 'paused'::"AgentTriggerStatus" END,
    'Incoming agent email', NEW.channel_id, now())
  ON CONFLICT (admitted_mailbox_id) DO UPDATE SET enabled = EXCLUDED.enabled,
    status = EXCLUDED.status, updated_at = EXCLUDED.updated_at
  RETURNING id INTO standing_id;

  IF NOT enabled_now THEN
    DELETE FROM run_thread_pending_messages WHERE trigger_id = standing_id;
    UPDATE agent_trigger_deliveries d SET status = 'skipped'
      WHERE d.trigger_id = standing_id AND (
        d.status = 'pending' OR (d.status = 'delivered' AND EXISTS (
          SELECT 1 FROM runs r WHERE r.trigger_delivery_id = d.id AND r.status = 'pending'
        ))
      );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_mailboxes_admitted_trigger
  AFTER INSERT OR UPDATE OF enabled, status, retired_at, deleted_at ON agent_mailboxes
  FOR EACH ROW EXECUTE FUNCTION sync_agent_mail_admitted_trigger();

INSERT INTO agent_triggers (id, admitted_mailbox_id, agent_id, type, enabled, status,
  name, target_channel_id, updated_at)
SELECT gen_random_uuid(), id, agent_id, 'event', live,
  CASE WHEN live THEN 'active'::"AgentTriggerStatus" ELSE 'paused'::"AgentTriggerStatus" END,
  'Incoming agent email', channel_id, now()
FROM (
  SELECT id, agent_id, channel_id,
    enabled AND status = 'active' AND retired_at IS NULL AND deleted_at IS NULL AS live
  FROM agent_mailboxes
) mailboxes
ON CONFLICT (admitted_mailbox_id) DO NOTHING;

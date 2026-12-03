-- Explicit Sentry repair can readmit a failed, unsent receipt after the
-- original authority and destination are revalidated under the rule update.
CREATE OR REPLACE FUNCTION capture_delivery_launch_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT COALESCE((
      OLD.status = 'failed' AND NEW.status = 'failed'
      AND OLD.source IN ('webhook', 'sentry:issue')
      AND NEW.source IS NOT DISTINCT FROM OLD.source
      AND NEW.trigger_id = OLD.trigger_id AND NEW.payload = OLD.payload
      AND NEW.dedupe_key IS NOT DISTINCT FROM OLD.dedupe_key
      AND NEW.next_retry_at IS NOT NULL AND NEW.retry_count = 0
      AND NOT EXISTS (SELECT 1 FROM runs WHERE trigger_delivery_id = OLD.id)
      AND EXISTS (
        SELECT 1 FROM agent_triggers
        WHERE id = OLD.trigger_id AND enabled AND status = 'active'
          AND type = 'webhook' AND config ? 'sentry' AND launch_revision = NEW.launch_revision
      )
    ), false) THEN
      NEW.launch_revision := OLD.launch_revision;
    END IF;
  ELSIF NEW.launch_revision = '' THEN
    SELECT launch_revision INTO NEW.launch_revision FROM agent_triggers WHERE id = NEW.trigger_id;
  END IF;
  RETURN NEW;
END $$;

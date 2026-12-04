-- The same adoption lookup protects stale pending settlement and Sentry repair.
CREATE FUNCTION trigger_delivery_has_adoption(delivery_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM runs r WHERE r.trigger_delivery_id = delivery_id
      OR r.task_set_controller_delivery_id = delivery_id
      OR r.drained_trigger_delivery_ids @> ARRAY[delivery_id]
  ) OR EXISTS (
    SELECT 1 FROM independent_run_admission_receipts receipt
    WHERE receipt.trigger_delivery_ids @> ARRAY[delivery_id]
  ) OR EXISTS (
    SELECT 1 FROM workflow_runs workflow WHERE workflow.trigger_delivery_id = delivery_id
  );
$$;

CREATE FUNCTION sentry_delivery_is_unclaimed(delivery_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT trigger_delivery_has_adoption(delivery_id)
    AND NOT EXISTS (
      SELECT 1 FROM run_thread_pending_messages pending WHERE pending.trigger_delivery_id = delivery_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM agent_mailbox_messages mail
      WHERE mail.trigger_delivery_id = delivery_id OR mail.task_set_controller_delivery_id = delivery_id
    );
$$;

CREATE OR REPLACE FUNCTION capture_delivery_launch_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT COALESCE((
      OLD.status = 'failed' AND NEW.status = 'failed'
      AND OLD.next_retry_at IS NULL AND OLD.delivered_at IS NULL AND NEW.delivered_at IS NULL
      AND OLD.source IN ('webhook', 'sentry:issue')
      AND NEW.source IS NOT DISTINCT FROM OLD.source
      AND NEW.trigger_id = OLD.trigger_id AND NEW.payload = OLD.payload
      AND NEW.dedupe_key IS NOT DISTINCT FROM OLD.dedupe_key
      AND NEW.next_retry_at IS NOT NULL AND NEW.retry_count = 0
      AND sentry_delivery_is_unclaimed(OLD.id)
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

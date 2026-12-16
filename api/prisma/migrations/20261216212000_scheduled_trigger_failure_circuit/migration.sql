ALTER TABLE agent_triggers
  ADD COLUMN consecutive_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN last_scheduled_failure text,
  ADD CONSTRAINT scheduled_trigger_failure_count CHECK (consecutive_failures BETWEEN 0 AND 3) NOT VALID;
ALTER TABLE agent_triggers VALIDATE CONSTRAINT scheduled_trigger_failure_count;

ALTER TABLE agent_trigger_deliveries
  ADD COLUMN circuit_outcome_recorded boolean NOT NULL DEFAULT false;

UPDATE agent_trigger_deliveries SET circuit_outcome_recorded = true
  WHERE source = 'scheduler' AND status = 'failed' AND next_retry_at IS NULL;

-- Settle in commit order under the trigger row lock. The caller owns the
-- occurrence receipt, so replay and alternate terminal paths cannot count it twice.
CREATE FUNCTION public.record_scheduled_trigger_outcome(
  trigger_key uuid, admitted_revision text, outcome text
) RETURNS boolean LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  tripped_revision integer;
  visibility_revision text;
BEGIN
  UPDATE agent_triggers
  SET consecutive_failures = CASE WHEN outcome IS NULL THEN 0 ELSE consecutive_failures + 1 END,
      last_scheduled_failure = outcome,
      enabled = outcome IS NULL OR consecutive_failures < 2,
      status = CASE WHEN outcome IS NOT NULL AND consecutive_failures = 2
        THEN 'error'::"AgentTriggerStatus" ELSE status END,
      health_reason = CASE WHEN outcome IS NOT NULL AND consecutive_failures = 2
        THEN 'consecutive_failures' ELSE health_reason END,
      health_revision = health_revision + CASE WHEN outcome IS NOT NULL AND consecutive_failures = 2 THEN 1 ELSE 0 END
  WHERE id = trigger_key AND launch_revision = admitted_revision
    AND retired_at IS NULL AND enabled AND type IN ('scheduled', 'interval')
    AND (status = 'active' OR (status = 'paused' AND next_run_at IS NULL))
  RETURNING CASE WHEN consecutive_failures = 3 THEN health_revision END, config->>'visibilityRevision'
  INTO tripped_revision, visibility_revision;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF tripped_revision IS NOT NULL THEN
    INSERT INTO queue_jobs (topic, payload, status, attempt, max_attempts, enqueued_at, idempotency_key)
    VALUES ('trigger.circuit-alert', jsonb_strip_nulls(jsonb_build_object(
      'triggerId', trigger_key, 'healthRevision', tripped_revision, 'visibilityRevision', visibility_revision,
      'status', 'error', 'reason', 'consecutive_failures', 'scheduledFailure', outcome
    )), 'pending', 0, 3, now(), 'trigger-health:' || trigger_key || ':' || tripped_revision)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    PERFORM pg_notify('nessie_queue', 'trigger.circuit-alert');
  END IF;
  RETURN true;
END;
$$;

CREATE FUNCTION public.record_scheduled_delivery_failure() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW.source <> 'scheduler' OR NEW.circuit_outcome_recorded THEN RETURN NEW; END IF;
  IF NEW.status = 'failed' AND NEW.next_retry_at IS NULL THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.next_retry_at IS NOT NULL THEN
      PERFORM public.record_scheduled_trigger_outcome(NEW.trigger_id, NEW.launch_revision, 'delivery_failed');
    END IF;
    NEW.circuit_outcome_recorded := true;
  ELSIF NEW.status = 'delivered' AND NEW.result ? 'messageId' THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.result IS DISTINCT FROM NEW.result THEN
      PERFORM public.record_scheduled_trigger_outcome(NEW.trigger_id, NEW.launch_revision, NULL);
    END IF;
    NEW.circuit_outcome_recorded := true;
  END IF;
  RETURN NEW;
END;
$$;

-- Run completion and terminal failure can each be replayed by the queue. Both
-- share the original delivery receipt, including across operator workflow retries.
CREATE FUNCTION public.record_scheduled_execution_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  delivery agent_trigger_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO delivery FROM agent_trigger_deliveries
    WHERE id = NEW.trigger_delivery_id AND source = 'scheduler'
      AND NOT circuit_outcome_recorded FOR NO KEY UPDATE;
  IF FOUND THEN
    PERFORM public.record_scheduled_trigger_outcome(delivery.trigger_id, delivery.launch_revision,
      CASE WHEN NEW.status::text = 'failed' THEN TG_ARGV[0] END);
    UPDATE agent_trigger_deliveries SET circuit_outcome_recorded = true WHERE id = delivery.id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.reset_scheduled_trigger_circuit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.consecutive_failures := 0;
  NEW.last_scheduled_failure := NULL;
  IF OLD.health_reason = 'consecutive_failures' THEN
    NEW.health_reason := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER scheduled_delivery_terminal_outcome
BEFORE INSERT OR UPDATE OF status, next_retry_at, result ON agent_trigger_deliveries
FOR EACH ROW EXECUTE FUNCTION public.record_scheduled_delivery_failure();

CREATE TRIGGER scheduled_agent_execution_terminal_outcome
AFTER UPDATE OF status ON runs FOR EACH ROW
WHEN (NEW.trigger_delivery_id IS NOT NULL AND NEW.status IN ('completed', 'failed') AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.record_scheduled_execution_outcome('agent_run_failed');

CREATE TRIGGER scheduled_workflow_execution_terminal_outcome
AFTER UPDATE OF status ON workflow_runs FOR EACH ROW
WHEN (NEW.trigger_delivery_id IS NOT NULL AND NEW.status IN ('completed', 'failed') AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.record_scheduled_execution_outcome('workflow_run_failed');

CREATE TRIGGER scheduled_trigger_circuit_reset
BEFORE UPDATE OF enabled ON agent_triggers FOR EACH ROW
WHEN (NOT OLD.enabled AND NEW.enabled)
EXECUTE FUNCTION public.reset_scheduled_trigger_circuit();

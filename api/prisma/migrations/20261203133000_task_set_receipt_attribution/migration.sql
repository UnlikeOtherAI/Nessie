ALTER TABLE runs ADD COLUMN task_set_controller_delivery_id uuid
  REFERENCES agent_trigger_deliveries(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE agent_mailbox_messages ADD COLUMN task_set_controller_delivery_id uuid
  REFERENCES agent_trigger_deliveries(id) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX runs_task_set_controller_delivery_id_idx ON runs(task_set_controller_delivery_id);
CREATE INDEX agent_mailbox_messages_task_set_controller_delivery_id_idx
  ON agent_mailbox_messages(task_set_controller_delivery_id);

CREATE FUNCTION preserve_task_set_controller_delivery() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF NEW.task_set_controller_delivery_id IS NOT NULL
    AND NEW.task_set_controller_delivery_id IS DISTINCT FROM OLD.task_set_controller_delivery_id THEN
    RAISE EXCEPTION 'task-set controller delivery is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER preserve_run_task_set_controller_delivery
  BEFORE UPDATE OF task_set_controller_delivery_id ON runs
  FOR EACH ROW EXECUTE FUNCTION preserve_task_set_controller_delivery();
CREATE TRIGGER preserve_mail_task_set_controller_delivery
  BEFORE UPDATE OF task_set_controller_delivery_id ON agent_mailbox_messages
  FOR EACH ROW EXECUTE FUNCTION preserve_task_set_controller_delivery();

CREATE FUNCTION launch_task_set_manual_delivery(candidate_set uuid, selected_team uuid)
RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT delivery.id
FROM task_sets controller
JOIN audit_logs admission ON admission.id = launch_task_set_latest_authorization(controller.id, controller.organization_id)
JOIN agent_trigger_deliveries delivery ON delivery.id = CASE WHEN admission.metadata->>'triggerDeliveryId'
  ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  THEN (admission.metadata->>'triggerDeliveryId')::uuid END
JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id AND trigger.agent_id = controller.execution_agent_id
WHERE controller.id = candidate_set AND admission.actor_type = 'user'
  AND admission.actor_id = controller.owner_user_id::text
  AND delivery.source = 'explicit_human_start'
  AND delivery.payload->>'kind' = replace(admission.action, '.', '_')
  AND delivery.payload->>'subjectId' = controller.id::text
  AND delivery.payload->>'actorId' = controller.owner_user_id::text
  AND delivery.payload->>'organizationId' = controller.organization_id::text
  AND delivery.payload->>'teamId' = selected_team::text
  AND delivery.payload->'processor' = controller.processor
  AND delivery.payload->'processorPin' = COALESCE(controller.processor_pin, 'null'::jsonb)
  AND launch_delivery_is_current(delivery.id, trigger.id);
$function$;

-- Verify the persisted receipt against this exact run and its controller.
-- Historical reads deliberately avoid the controller's current processor and latest audit.
CREATE FUNCTION launch_task_set_run_manual_delivery(
  candidate_run uuid, selected_org uuid, selected_team uuid, reader uuid
) RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
SELECT delivery.id
FROM runs run
JOIN threads thread ON thread.id = run.thread_id
JOIN channels channel ON channel.id = thread.channel_id
JOIN agent_trigger_deliveries delivery ON delivery.id = run.task_set_controller_delivery_id
JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id AND trigger.type = 'manual'
JOIN task_sets controller ON controller.id = CASE WHEN delivery.payload->>'subjectId'
  ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  THEN (delivery.payload->>'subjectId')::uuid END
WHERE run.id = candidate_run AND channel.organization_id = selected_org AND channel.team_id = selected_team
  AND controller.organization_id = selected_org AND controller.owner_user_id = reader
  AND delivery.source = 'explicit_human_start' AND delivery.payload->>'actorId' = reader::text
  AND delivery.payload->>'organizationId' = selected_org::text AND delivery.payload->>'teamId' = selected_team::text
  AND EXISTS (
    SELECT 1 FROM audit_logs audit
    WHERE audit.organization_id = selected_org AND audit.resource_type = 'task_set'
      AND audit.resource_id = controller.id::text AND audit.outcome = 'success'
      AND audit.actor_type = 'user' AND audit.actor_id = reader::text
      AND audit.action IN ('task_set.start', 'task_set.resume', 'task_set.retry')
      AND delivery.payload->>'kind' = replace(audit.action, '.', '_')
      AND audit.metadata->>'triggerDeliveryId' = delivery.id::text
  )
  AND ((
    trigger.agent_id = run.agent_id AND EXISTS (
      SELECT 1 FROM task_set_attempts attempt
      JOIN task_set_items item ON item.id = attempt.item_id
      WHERE attempt.run_id = run.id AND item.task_set_id = controller.id
        AND attempt.input_snapshot->'processor' = delivery.payload->'processor'
        AND attempt.input_snapshot->'processorPin' = delivery.payload->'processorPin'
    )
  ) OR EXISTS (
    SELECT 1 FROM messages kickoff
    JOIN agent_mailbox_messages mail ON mail.id = CASE
      WHEN kickoff.client_message_id ~ '^mailbox:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      THEN substring(kickoff.client_message_id FROM 9)::uuid END
    WHERE kickoff.id = run.trigger_message_id AND kickoff.thread_id = run.thread_id AND kickoff.role = 'system'
      AND mail.task_set_id = controller.id AND mail.task_set_controller_delivery_id = delivery.id
      AND mail.organization_id = selected_org AND mail.channel_id = channel.id
      AND mail.to_agent_id = run.agent_id AND mail.from_agent_id = trigger.agent_id
      AND mail.actor_type = 'user' AND mail.actor_id = reader
  ));
$function$;

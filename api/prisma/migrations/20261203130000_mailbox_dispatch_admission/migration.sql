-- NULL delegates other origins to their ordinary admission check. Once an
-- addressed human mailbox message has a receipt, that exact receipt governs
-- the kickoff, including when the sender also linked a plan or workflow.
CREATE FUNCTION launch_mailbox_dispatch_admission(
  candidate_agent uuid, candidate_actor text, candidate_message uuid,
  candidate_trigger uuid, candidate_delivery uuid,
  target_thread uuid, target_channel uuid, source_org uuid, selected_team uuid
)
RETURNS boolean LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, public, pg_temp
SET jit = off
AS $function$
DECLARE
  bound_mail agent_mailbox_messages%ROWTYPE;
BEGIN
  IF candidate_message IS NOT NULL THEN
    SELECT mail.* INTO bound_mail
    FROM messages kickoff
    JOIN agent_mailbox_messages mail ON mail.id = CASE
      WHEN kickoff.client_message_id ~ '^mailbox:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN substring(kickoff.client_message_id FROM 9)::uuid END
    WHERE kickoff.id = candidate_message AND kickoff.thread_id = target_thread AND kickoff.role = 'system'
      AND mail.trigger_delivery_id IS NOT NULL;
  END IF;

  IF bound_mail.id IS NOT NULL THEN
    RETURN EXISTS (
      SELECT 1 FROM agent_trigger_deliveries delivery
      JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
      WHERE delivery.id = candidate_delivery AND delivery.id = bound_mail.trigger_delivery_id
        AND delivery.source = 'explicit_human_start' AND delivery.payload->>'kind' = 'mailbox_dispatch'
        AND trigger.type = 'manual' AND trigger.agent_id = candidate_agent
        AND launch_delivery_is_current(delivery.id, candidate_trigger)
        AND delivery.payload->>'subjectId' = bound_mail.id::text
        AND bound_mail.actor_type = 'user' AND bound_mail.actor_id::text = candidate_actor
        AND delivery.payload->>'actorId' = candidate_actor
        AND bound_mail.to_agent_id = candidate_agent
        AND bound_mail.organization_id = source_org AND delivery.payload->>'organizationId' = source_org::text
        AND bound_mail.creation_team_id = selected_team AND delivery.payload->>'teamId' = selected_team::text
        AND bound_mail.channel_id = target_channel AND delivery.payload->>'channelId' = target_channel::text
        AND (bound_mail.thread_id IS NULL OR bound_mail.thread_id = target_thread)
        AND (delivery.payload->>'threadId') IS NOT DISTINCT FROM bound_mail.thread_id::text
    );
  END IF;

  IF candidate_delivery IS NOT NULL AND EXISTS (
    SELECT 1 FROM agent_trigger_deliveries delivery WHERE delivery.id = candidate_delivery
      AND delivery.source = 'explicit_human_start' AND delivery.payload->>'kind' = 'mailbox_dispatch'
  ) THEN
    RETURN false;
  END IF;
  RETURN NULL;
END;
$function$;

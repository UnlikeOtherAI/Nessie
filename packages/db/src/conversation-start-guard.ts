import { Prisma } from '@prisma/client'

// NULL leaves an unrelated launch to its own admission rules. A chat start is
// decided here even when an old queue row or a previous write permit exists.
export const conversationStartAdmission = (
  team: Prisma.Sql, organization: Prisma.Sql, actorTeam: Prisma.Sql, subject: Prisma.Sql, effectiveUser: Prisma.Sql,
  matchesMessage = Prisma.sql`true`,
) => Prisma.sql`
  SELECT COALESCE(
    (${matchesMessage}) AND m.role = 'user' AND m.thread_id = t.id AND m.agent_id IS NULL AND m.user_id::text = origin.actor_id
    AND m.metadata->>'delegatedFromRunId' IS NULL
    AND delivery.source = 'explicit_human_start' AND delivery.status = 'delivered'
    AND rule.type = 'manual' AND rule.agent_id = origin.agent_id AND rule.id = origin.trigger_id
    AND delivery.payload->>'kind' = 'conversation_message'
    AND launch_delivery_is_current(delivery.id, rule.id)
    AND delivery.payload->>'subjectId' = m.id::text AND delivery.payload->>'threadId' = t.id::text
    AND delivery.payload->>'channelId' = c.id::text AND delivery.payload->>'actorId' = origin.actor_id
    AND delivery.payload->>'organizationId' = c.organization_id::text AND (${organization}) = c.organization_id::text
    AND delivery.payload->>'teamId' = (${team})::text AND (${actorTeam}) = delivery.payload->>'teamId'
    AND delivery.payload->>'principalUserId' IS NOT DISTINCT FROM origin.principal_id::text
    AND COALESCE(${effectiveUser}, origin.actor_id) = COALESCE(origin.principal_id::text, origin.actor_id)
    AND delivery.payload->>'uoaSubject' IS NOT DISTINCT FROM (${subject}), false) AS allowed
  FROM (SELECT 1) anchor
  LEFT JOIN messages m ON m.id = origin.message_id
  LEFT JOIN agent_trigger_deliveries delivery ON delivery.id = origin.delivery_id
  LEFT JOIN agent_triggers rule ON rule.id = delivery.trigger_id
  WHERE (delivery.source = 'explicit_human_start' AND delivery.payload->>'kind' = 'conversation_message')
    OR (m.role = 'user' AND m.user_id IS NOT NULL AND m.agent_id IS NULL AND m.metadata->>'delegatedFromRunId' IS NULL
      AND NOT EXISTS (SELECT 1 FROM runs child JOIN runs parent ON parent.id = origin.parent_id
        AND parent.thread_id = t.id AND parent.agent_id = origin.agent_id
        AND launch_run_has_evidence(parent.id, fence.cutoff) AND launch_run_contributors_current(parent.id)
        WHERE child.id = origin.run_id
        AND origin.parent_id IN (child.restart_of_run_id, child.continuation_of_run_id))
      AND NOT COALESCE(delivery.source = 'explicit_human_start' AND rule.type = 'manual'
        AND rule.agent_id = origin.agent_id AND delivery.status = 'delivered'
        AND delivery.payload->>'kind' IN ('computer_launch', 'integration_handoff')
        AND delivery.payload->>'subjectId' = t.id::text AND delivery.payload->>'actorId' = origin.actor_id
        AND delivery.payload->>'teamId' = (${team})::text AND delivery.payload->>'organizationId' = c.organization_id::text
        AND m.user_id::text = origin.actor_id, false))
`

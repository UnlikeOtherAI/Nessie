import { Prisma, type PrismaClient } from '@prisma/client'
import { channelOwningTeamIdSql } from './team-scope.js'

const owningTeam = channelOwningTeamIdSql(Prisma.sql`channel`)

/** A queue write permit and a historical run are evidence, never permission to start. */
export const runHasCurrentStartOccurrence = async (
  db: Pick<PrismaClient, '$queryRaw'>, runId: string,
): Promise<boolean> => {
  const [row] = await db.$queryRaw<{ allowed: boolean }[]>(Prisma.sql`
    SELECT CASE WHEN proof.nested_lineage IS NULL THEN
      delivery.id IS NOT NULL AND delivery.status = 'delivered'
      AND rule.agent_id = r.agent_id AND launch_delivery_is_current(delivery.id, r.trigger_id)
      AND NOT nested_run_requires_occurrence(r.id)
      AND nested_explicit_start_subject(
        CASE WHEN delivery.source IN ('explicit_human_start', 'clients.service', 'clients.reply',
            'personal_sms.booking_request', 'personal_voice.booking_request') THEN delivery.payload::jsonb
          ELSE jsonb_build_object('actorId', human.origin->>'userId',
            'uoaSubject', human.origin #>> '{uoaIdentity,subject}',
            'organizationId', human.origin->>'organizationId', 'teamId', human.origin->>'teamId') END,
        org.id, scope.team_id) IS NOT NULL
    ELSE proof.verified AND occurrence.id IS NOT NULL AND occurrence.status = 'delivered'
      AND occurrence_rule.agent_id = r.agent_id AND occurrence.launch_revision = occurrence_rule.launch_revision
      AND root.id IS NOT NULL AND root.status = 'delivered' AND launch_delivery_is_current(root.id, root.trigger_id)
      AND EXISTS (SELECT 1 FROM users person WHERE CASE WHEN org.external_org_id IS NULL
        THEN person.uoa_sub IS NULL AND person.id::text = proof.nested_lineage->>'responsibleSubject'
        ELSE person.uoa_sub = proof.nested_lineage->>'responsibleSubject' END)
    END AND launch_run_contributors_current(r.id) AS allowed
    FROM runs r
    JOIN threads thread ON thread.id = r.thread_id
    JOIN channels channel ON channel.id = thread.channel_id
    JOIN organizations org ON org.id = channel.organization_id
    CROSS JOIN independent_run_admission_fence fence
    CROSS JOIN LATERAL (SELECT ${owningTeam} AS team_id OFFSET 0) scope
    LEFT JOIN independent_run_admission_receipts proof ON proof.run_id = r.id
    LEFT JOIN agent_trigger_deliveries occurrence ON occurrence.id = (proof.nested_lineage->>'deliveryId')::uuid
      AND occurrence.trigger_id = (proof.nested_lineage->>'triggerId')::uuid
    LEFT JOIN agent_triggers occurrence_rule ON occurrence_rule.id = occurrence.trigger_id
    LEFT JOIN agent_trigger_deliveries root ON root.id = (proof.nested_lineage->>'rootDeliveryId')::uuid
      AND root.trigger_id = (proof.nested_lineage->>'rootTriggerId')::uuid
    LEFT JOIN agent_trigger_deliveries delivery ON delivery.id = r.trigger_delivery_id
    LEFT JOIN agent_triggers rule ON rule.id = delivery.trigger_id
    CROSS JOIN LATERAL (
      SELECT r.authorization_origin->'actionContext' AS action, r.authorization_origin->'tenant' AS tenant,
        r.authorization_origin #>> '{actor,actorType}' AS actor_type,
        r.authorization_origin #>> '{actor,actorId}' AS actor_id
    ) authority
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN delivery.source = 'manual' AND (delivery.history_audience IS NULL OR delivery.history_audience = 'team')
          THEN delivery.manual_authority #> '{invokerOrigin}'
        WHEN authority.actor_type = 'agent' AND authority.action->'authorizerOrigin' IS NOT NULL
          THEN authority.action->'authorizerOrigin'
        WHEN authority.actor_type IN ('agent', 'user')
          OR (authority.actor_type = 'service' AND delivery.source = 'agent-mail')
          THEN jsonb_build_object('userId', CASE WHEN authority.actor_type = 'user' THEN authority.actor_id
              ELSE authority.action->>'effectiveUserId' END,
            'organizationId', authority.tenant->>'organizationId', 'teamId', authority.tenant->>'teamId',
            'uoaIdentity', authority.action->'uoaIdentity')
      END AS origin
    ) human
    WHERE r.id = ${runId}::uuid AND (proof.verified OR (
      r.created_at < fence.cutoff AND launch_run_has_evidence(r.id, fence.cutoff)
    ))
  `)
  return row?.allowed === true
}

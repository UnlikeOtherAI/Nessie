import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { channelOwningTeamIdSql } from './team-scope.js'

const SOURCE = 'channel_policy'

/** The admitting occurrence is also retained by restarts and downstream runs. */
export const channelPolicyContributorsCurrent = (deliveryIds: Prisma.Sql) => Prisma.sql`
  NOT EXISTS (
    SELECT 1 FROM agent_trigger_deliveries occurrence
    JOIN agent_triggers policy ON policy.id = occurrence.trigger_id
    WHERE occurrence.id = ANY(${deliveryIds}) AND occurrence.source = ${SOURCE}
      AND NOT EXISTS (
        SELECT 1 FROM channels room
        JOIN organizations org ON org.id = room.organization_id
        JOIN teams team ON team.id = (${channelOwningTeamIdSql(Prisma.sql`room`)})
        JOIN threads t ON t.id = policy.target_thread_id AND t.channel_id = room.id
        JOIN messages kickoff ON kickoff.id = policy.id AND kickoff.thread_id = t.id
        JOIN messages post ON post.id::text = occurrence.payload->>'messageId' AND post.thread_id = t.id
        JOIN users speaker ON speaker.id = post.user_id
        JOIN users owner ON owner.id::text = occurrence.payload->>'ownerId'
        JOIN agent_bindings binding ON binding.agent_id = policy.agent_id AND binding.channel_id = room.id
          AND binding.principal_user_id::text IS NOT DISTINCT FROM occurrence.payload->>'principalUserId'
        JOIN agents agent ON agent.id = binding.agent_id AND agent.organization_id = org.id
          AND agent.deleted_at IS NULL AND agent.visibility <> 'private'
        WHERE room.id = policy.target_channel_id AND room.deleted_at IS NULL AND room.archived_at IS NULL
          AND policy.type = 'event' AND policy.event_name = 'channel.policy' AND policy.scope_ref = org.id
          AND kickoff.role = 'system' AND kickoff.agent_id = policy.agent_id
          AND kickoff.id::text = occurrence.payload->>'kickoffId'
          AND kickoff.metadata #>> '{channelPolicyKickoff,sourceMessageId}' = post.id::text
          AND kickoff.channel_decision #>> '{authorizer,actor,actorId}' = owner.id::text
          AND kickoff.channel_decision #>> '{authorizer,actionContext,uoaIdentity,subject}'
            IS NOT DISTINCT FROM owner.uoa_sub
          AND kickoff.channel_decision #>> '{decisions,0,policyWork}' = 'true'
          AND kickoff.channel_decision #>> '{decisions,0,agentId}' = agent.id::text
          AND kickoff.channel_decision #>> '{decisions,0,principalUserId}'
            IS NOT DISTINCT FROM occurrence.payload->>'principalUserId'
          AND post.role = 'user' AND post.agent_id IS NULL AND post.deleted_at IS NULL
          AND speaker.id::text = occurrence.payload->>'speakerId'
          AND speaker.uoa_sub IS NOT DISTINCT FROM occurrence.payload->>'speakerSubject'
          AND owner.uoa_sub IS NOT DISTINCT FROM occurrence.payload->>'ownerSubject'
          AND team.id::text = occurrence.payload->>'teamId' AND org.id::text = occurrence.payload->>'organizationId'
          AND (room.visibility = 'public' OR EXISTS (
            SELECT 1 FROM channel_members member WHERE member.channel_id = room.id AND member.user_id = owner.id
          ))
          AND ((org.external_org_id IS NULL AND speaker.uoa_sub IS NULL AND owner.uoa_sub IS NULL
              AND EXISTS (SELECT 1 FROM organization_members member WHERE member.organization_id = org.id
                AND member.user_id = owner.id AND member.deactivated_at IS NULL))
            OR (team.external_org_id = org.external_org_id AND team.external_team_id IS NOT NULL
              AND kickoff.channel_decision #>> '{authorizer,actionContext,uoaIdentity,organizationId}' = org.external_org_id
              AND kickoff.channel_decision #>> '{authorizer,actionContext,uoaIdentity,teamId}' = team.external_team_id
              AND speaker.uoa_sub IS NOT NULL AND owner.uoa_sub IS NOT NULL))
      )
  )
`

/** A root kickoff may run only with its own occurrence and saved principal. */
export const channelPolicyRootCurrent = (actor: {
  id: string | null; subject: string | null; effectiveUserId: string | null;
  teamId: string | null; organizationId: string | null; purpose: string | null;
  messageId: string | null; interactive: boolean;
}) => Prisma.sql`
  NOT EXISTS (
    SELECT 1 FROM messages kickoff WHERE kickoff.id = r.trigger_message_id AND kickoff.thread_id = r.thread_id
      AND kickoff.role = 'system' AND kickoff.metadata ? 'channelPolicyKickoff'
      AND r.restart_of_run_id IS NULL AND r.continuation_of_run_id IS NULL AND r.launch_parent_run_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM agent_trigger_deliveries occurrence
        WHERE occurrence.id = r.trigger_delivery_id AND occurrence.trigger_id = r.trigger_id
          AND occurrence.source = ${SOURCE} AND occurrence.trigger_id = kickoff.id
          AND occurrence.payload->>'ownerId' = ${actor.id}
          AND occurrence.payload->>'ownerId' = ${actor.effectiveUserId}
          AND occurrence.payload->>'ownerSubject' IS NOT DISTINCT FROM ${actor.subject}::text
          AND occurrence.payload->>'teamId' = ${actor.teamId}
          AND occurrence.payload->>'organizationId' = ${actor.organizationId}
          AND ${actor.purpose}::text = 'channel.policy'
          AND (${actor.messageId}::uuid IS NULL OR kickoff.id = ${actor.messageId}::uuid)
          AND NOT ${actor.interactive}
          AND occurrence.payload->>'principalUserId' IS NOT DISTINCT FROM r.principal_user_id::text
      )
  )
`

/** Bind the classified post and its saved policy authorizer to one event occurrence. */
export const recordChannelPolicyDelivery = async (
  tx: Prisma.TransactionClient,
  speaker: AuthorizedActionContext,
  authorizer: AuthorizedActionContext,
  input: { agentId: string; principalUserId?: string | undefined; channelId: string; threadId: string;
    messageId: string; kickoffId: string },
) => {
  const teamId = authorizer.tenant.teamId
  const organizationId = authorizer.tenant.organizationId
  const ownerId = authorizer.actor.actorId
  const speakerId = speaker.actor.actorId
  const ownerSubject = authorizer.actionContext.uoaIdentity?.subject ?? null
  const speakerIdentity = speaker.actionContext.uoaIdentity
  const speakerSubject = speakerIdentity?.subject ?? null
  if (speaker.actor.actorType !== 'user' || speaker.tenant.organizationId !== organizationId
    || speaker.tenant.teamId !== teamId || authorizer.actor.actorType !== 'user'
    || authorizer.actionContext.purpose !== 'channel.policy' || authorizer.actionContext.effectiveUserId !== ownerId
    || authorizer.actionContext.channelId !== input.channelId || !teamId
    || (speakerIdentity && (!speakerIdentity.assuranceCredentialId || speakerIdentity.tokenVersion == null))) {
    return null
  }
  const [origin] = await tx.$queryRaw<{ valid: boolean }[]>(Prisma.sql`
    SELECT EXISTS (
      SELECT 1 FROM messages kickoff
      JOIN threads t ON t.id = kickoff.thread_id JOIN channels c ON c.id = t.channel_id
      JOIN organizations org ON org.id = c.organization_id
      JOIN teams team ON team.id = ${teamId}::uuid AND team.id = (${channelOwningTeamIdSql(Prisma.sql`c`)})
      JOIN messages post ON post.id = ${input.messageId}::uuid AND post.thread_id = t.id
      JOIN users speaker ON speaker.id = post.user_id
      JOIN users owner ON owner.id = ${ownerId}::uuid
      JOIN queue_jobs ingress ON ingress.topic = 'orchestrate.decide'
        AND (ingress.idempotency_key IN ('orchestrate:' || post.id,
          'orchestrate:invite:' || post.id || ':' || kickoff.agent_id)
          OR (ingress.idempotency_key = 'orchestrate:outbox:' || post.id AND EXISTS (
            SELECT 1 FROM outbox_items item WHERE item.sent_back_message_id = post.id AND item.organization_id = org.id
          ))
          OR EXISTS (SELECT 1 FROM agent_cards card WHERE card.response_message_id = post.id AND card.thread_id = t.id
            AND card.agent_id = kickoff.agent_id AND card.organization_id = org.id
            AND ingress.idempotency_key = 'orchestrate:card:' || card.id))
      WHERE c.id = ${input.channelId}::uuid AND org.id = ${organizationId}::uuid AND c.type = 'standard'
        AND c.system_channel_type IS NULL AND c.deleted_at IS NULL AND c.archived_at IS NULL
        AND kickoff.id = ${input.kickoffId}::uuid AND t.id = ${input.threadId}::uuid
        AND kickoff.role = 'system' AND kickoff.agent_id = ${input.agentId}::uuid
        AND kickoff.metadata #>> '{channelPolicyKickoff,sourceMessageId}' = post.id::text
        AND post.role = 'user' AND post.agent_id IS NULL AND post.deleted_at IS NULL
        AND post.metadata->>'delegatedFromRunId' IS NULL AND speaker.id = ${speakerId}::uuid
        AND ingress.payload->>'messageId' = post.id::text AND ingress.payload->>'threadId' = t.id::text
        AND ingress.payload->>'channelId' = c.id::text
        AND ingress.payload #>> '{actorContext,actor,actorId}' = speaker.id::text
        AND ingress.payload #>> '{actorContext,actor,actorType}' = 'user'
        AND ingress.payload #>> '{actorContext,tenant,organizationId}' = org.id::text
        AND ingress.payload #>> '{actorContext,tenant,teamId}' = team.id::text
        AND ingress.payload #> '{actorContext,actionContext,uoaIdentity}' IS NOT DISTINCT FROM
          ${speakerIdentity ? JSON.stringify(speakerIdentity) : null}::jsonb
        AND kickoff.channel_decision #>> '{authorizer,actor,actorId}' = owner.id::text
        AND kickoff.channel_decision #>> '{authorizer,tenant,teamId}' = team.id::text
        AND kickoff.channel_decision #>> '{authorizer,actionContext,uoaIdentity,subject}'
          IS NOT DISTINCT FROM ${ownerSubject}
        AND ((org.external_org_id IS NULL AND speaker.uoa_sub IS NULL AND owner.uoa_sub IS NULL
            AND ${speakerSubject}::text IS NULL AND ${ownerSubject}::text IS NULL)
          OR (org.external_org_id = ${authorizer.actionContext.uoaIdentity?.organizationId ?? null}
            AND org.external_org_id = ${speakerIdentity?.organizationId ?? null}
            AND team.external_org_id = org.external_org_id
            AND team.external_team_id = ${authorizer.actionContext.uoaIdentity?.teamId ?? null}
            AND team.external_team_id = ${speakerIdentity?.teamId ?? null}
            AND owner.uoa_sub = ${ownerSubject} AND speaker.uoa_sub = ${speakerSubject}))
    ) AS valid
  `)
  if (!origin?.valid) return null
  // The caller owns the agent/thread slot lock. Each hidden kickoff therefore
  // issues one closed occurrence even if orchestration is delivered again.
  const triggerId = input.kickoffId
  const existing = await tx.agentTriggerDelivery.findUnique({
    where: { triggerId_dedupeKey: { triggerId, dedupeKey: input.messageId } },
    select: { id: true, source: true },
  })
  if (existing) {
    return existing.source === SOURCE ? { triggerId, triggerDeliveryId: existing.id, replay: true } : null
  }
  const now = new Date()
  await tx.agentTrigger.create({ data: {
    id: triggerId, type: 'event', agentId: input.agentId, enabled: true, status: 'active',
    eventName: 'channel.policy', scopeKind: 'organization', scopeRef: organizationId,
    targetChannelId: input.channelId, targetThreadId: input.threadId, lastFiredAt: now, retiredAt: now,
  } })
  const delivery = await tx.agentTriggerDelivery.create({ data: {
    triggerId, source: SOURCE, dedupeKey: input.messageId, deliveredAt: now, status: 'delivered',
    payload: {
      organizationId, teamId, speakerId, speakerSubject, ownerId, ownerSubject,
      principalUserId: input.principalUserId ?? null, messageId: input.messageId, kickoffId: input.kickoffId,
    },
  }, select: { id: true } })
  return { triggerId, triggerDeliveryId: delivery.id, replay: false }
}

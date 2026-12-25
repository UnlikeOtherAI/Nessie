import { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { EXPLICIT_START_DELIVERY, ManualStartAuthorityError,
  recordManualStartDelivery } from './manual-trigger-delivery.js'
import { channelOwningTeamIdSql } from './team-scope.js'

const CHAT_START = 'conversation_message'
export const conversationDeliveryWhere = {
  source: EXPLICIT_START_DELIVERY, payload: { path: ['kind'], equals: CHAT_START },
} satisfies Prisma.AgentTriggerDeliveryWhereInput

/** The same rule for a delivery already read. */
export const isConversationDelivery = (delivery: { source: string | null; payload: unknown } | null | undefined) =>
  delivery?.source === EXPLICIT_START_DELIVERY && typeof delivery.payload === 'object' && delivery.payload !== null
    && 'kind' in delivery.payload && delivery.payload.kind === CHAT_START

// Ingress is checked only while issuing the delivery. The delivery outlives queue retention.
const findConversationMessageAdmission = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  input: { agentId: string; principalUserId?: string | undefined;
    channelId: string; threadId: string; messageId: string },
) => {
  const teamId = actor.tenant.teamId
  const identity = actor.actionContext.uoaIdentity
  if (actor.actor.actorType !== 'user' || !teamId) return null
  const effectiveUserId = actor.actionContext.effectiveUserId
  if (effectiveUserId && effectiveUserId !== actor.actor.actorId
    && effectiveUserId !== input.principalUserId) return null
  if (identity && !identity.assuranceCredentialId) return null
  type Ingress = { admitted: boolean; voiceHandoff: boolean; parentId: string | null; issuer: unknown;
    presenceId: string | null }
  const [source] = await tx.$queryRaw<Ingress[]>(Prisma.sql`
      SELECT true AS admitted, origin.action->>'purpose' = 'voice.handoff' AS "voiceHandoff",
        origin.action->>'correlationId' AS "parentId", ingress.payload->'actorContext' AS issuer,
        (SELECT b.id FROM agent_bindings b WHERE b.agent_id = target.id AND b.channel_id = c.id
          AND b.principal_user_id = ${input.principalUserId ?? null}::uuid AND b.placement_authorizer IS NOT NULL
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(ingress.payload->'channelAgents') a
            WHERE a->>'presenceBindingId' = b.id::text AND a->>'id' = target.id::text
              AND a->>'principalUserId' = b.principal_user_id::text)
          AND target.agent_kind = 'personal_assistant' AND target.system_managed
          AND c.system_channel_type IS NULL FOR SHARE OF b) AS "presenceId" FROM messages m
      JOIN threads t ON t.id = m.thread_id JOIN channels c ON c.id = t.channel_id
      JOIN organizations org ON org.id = c.organization_id JOIN users person ON person.id = m.user_id
      JOIN teams team ON team.id = ${teamId}::uuid
      JOIN agents target ON target.id = ${input.agentId}::uuid AND target.organization_id = org.id
        AND target.deleted_at IS NULL AND (target.team_id IS NULL OR target.team_id = team.id)
      JOIN LATERAL (
        SELECT 'orchestrate:' || m.id AS key
        UNION ALL SELECT 'orchestrate:invite:' || m.id || ':' || target.id
        UNION ALL SELECT 'orchestrate:outbox:' || m.id FROM outbox_items item
          WHERE item.sent_back_message_id = m.id AND item.organization_id = org.id
        UNION ALL SELECT 'orchestrate:card:' || card.id FROM agent_cards card
          WHERE card.response_message_id = m.id AND card.thread_id = t.id
            AND card.organization_id = org.id AND card.agent_id = target.id
      ) source ON true
      JOIN queue_jobs ingress ON ingress.idempotency_key = source.key AND ingress.topic = 'orchestrate.decide'
      LEFT JOIN queue_jobs original ON original.idempotency_key = 'orchestrate:' || m.id
        AND original.topic = ingress.topic
      CROSS JOIN LATERAL (
        SELECT COALESCE(original.payload, ingress.payload) #> '{actorContext,actionContext}' AS action
      ) origin
      WHERE m.id = ${input.messageId}::uuid AND t.id = ${input.threadId}::uuid AND c.id = ${input.channelId}::uuid
        AND c.organization_id = ${actor.tenant.organizationId}::uuid AND team.id = (${channelOwningTeamIdSql(Prisma.sql`c`)})
        AND m.role = 'user' AND m.agent_id IS NULL AND m.user_id = ${actor.actor.actorId}::uuid
        AND m.metadata->>'delegatedFromRunId' IS NULL
        AND ingress.payload->>'messageId' = m.id::text AND ingress.payload->>'threadId' = t.id::text
        AND ingress.payload->>'channelId' = c.id::text
        AND ingress.payload #>> '{actorContext,actor,actorType}' = 'user'
        AND ingress.payload #>> '{actorContext,actor,actorId}' = person.id::text
        AND ingress.payload #>> '{actorContext,tenant,organizationId}' = org.id::text
        AND ingress.payload #>> '{actorContext,tenant,teamId}' = team.id::text
        AND ingress.payload #> '{actorContext,actionContext,uoaIdentity}' IS NOT DISTINCT FROM
          ${identity ? JSON.stringify(identity) : null}::jsonb
        AND ((org.external_org_id IS NULL AND person.uoa_sub IS NULL AND ${identity?.subject ?? null}::text IS NULL)
          OR (org.external_org_id = ${identity?.organizationId ?? null} AND team.external_team_id = ${identity?.teamId ?? null}
            AND person.uoa_sub = ${identity?.subject ?? null}))
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(ingress.payload->'channelAgents') candidate
          WHERE candidate->>'id' = ${input.agentId} AND candidate->>'principalUserId'
            IS NOT DISTINCT FROM ${input.principalUserId ?? null}::text)
      LIMIT 1 FOR KEY SHARE OF target
  `)
  if (!source?.admitted) return null
  const binding = { channelId: input.channelId, threadId: input.threadId,
    principalUserId: input.principalUserId ?? null, uoaSubject: identity?.subject ?? null }
  let parent: { parentDeliveryId: string; parentTriggerId: string } | undefined
  if (source.voiceHandoff || actor.actionContext.purpose === 'voice.handoff') {
    if (!source.voiceHandoff || !source.parentId) return null
    const scope = { ...binding, actorId: actor.actor.actorId, organizationId: actor.tenant.organizationId, teamId }
    const [current] = await tx.$queryRaw<{ parentDeliveryId: string; parentTriggerId: string }[]>(Prisma.sql`
      SELECT d.id AS "parentDeliveryId", d.trigger_id AS "parentTriggerId"
      FROM agent_trigger_deliveries d JOIN agent_triggers rule ON rule.id = d.trigger_id
      WHERE d.id = CASE WHEN pg_input_is_valid(${source.parentId}::text, 'uuid') THEN ${source.parentId}::uuid END
        AND conversation_voice_parent_current(d.id, d.trigger_id,
        ${JSON.stringify(scope)}::jsonb)
      FOR SHARE OF d, rule
    `)
    if (!current) return null
    parent = current
  }
  // A legacy pending PA turn already carries its execution principal. Issue the
  // receipt as the actual sender verified above, using the retained request.
  const issuer = effectiveUserId && effectiveUserId !== actor.actor.actorId
    ? AuthorizedActionContextSchema.safeParse(source.issuer).data : actor
  if (!issuer) return null
  const presence = source.presenceId ? { presenceBindingId: source.presenceId,
    requesterOrigin: captureActorAuthorityReference(issuer) as Prisma.InputJsonObject } : undefined
  // The connected app that sent the message for the person, for audit rows alone: a Restart runs in the
  // presser's context, which no longer names it. It is no part of the receipt's id.
  const { agentCredentialId } = issuer.actionContext
  return recordManualStartDelivery(tx, issuer, { agentId: input.agentId }, {
    kind: CHAT_START, actionKey: input.principalUserId ?? 'ordinary', subjectId: input.messageId,
    binding: { ...binding, ...parent, ...presence, ...(agentCredentialId ? { agentCredentialId } : {}) },
  }).catch((error: unknown) => {
    if (error instanceof ManualStartAuthorityError) return null
    throw error
  })
}

export const admitConversationMessage = async (...args: Parameters<typeof findConversationMessageAdmission>) => {
  const delivery = await findConversationMessageAdmission(...args)
  if (!delivery) throw new Error('CHAT_START_AUTHORITY_REQUIRED')
  return delivery
}

// A pre-upgrade composer turn can still prove its sender from retained ingress.
// The drain holds the slot lock while it binds the delivery to the pending row.
export const bindRetainedConversationMessages = async (
  tx: Prisma.TransactionClient,
  rows: Prisma.RunThreadPendingMessageGetPayload<{ include: {
    message: { select: { role: true } }
    triggerDelivery: { select: { source: true; payload: true } }
  } }>[],
) => {
  for (const row of rows) {
    if (row.message.role !== 'user' || !row.interactive || row.triggerId || row.triggerDeliveryId
      || row.launchParentRunId || row.mailboxMessageId) continue
    const actor = AuthorizedActionContextSchema.safeParse(row.actorContext)
    if (!actor.success) continue
    const receipt = await findConversationMessageAdmission(tx, actor.data, {
      ...row, principalUserId: row.principalUserId ?? undefined,
    })
    if (!receipt) continue
    const { triggerId, triggerDeliveryId } = receipt
    if (receipt.replay && await tx.run.findFirst({ where: {
      agentId: row.agentId, threadId: row.threadId, principalUserId: row.principalUserId,
      OR: [{ triggerDeliveryId }, { drainedTriggerDeliveryIds: { has: triggerDeliveryId } }],
    }, select: { id: true } })) continue
    const bound = await tx.runThreadPendingMessage.update({
      where: { seq: row.seq }, data: { triggerId, triggerDeliveryId },
      select: { triggerId: true, triggerDeliveryId: true,
        triggerDelivery: { select: { source: true, payload: true } } },
    })
    Object.assign(row, bound)
  }
}

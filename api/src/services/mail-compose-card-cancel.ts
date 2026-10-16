import { AgentCardSpecSchema, parseThreadId, type AuthorizedActionContext } from '@nessie/schemas'
import type { LoadedAgentCard } from './agent-cards.js'
import { claimOpenAgentCard } from './agent-card-claim.js'
import { emitAuditEvent } from './audit.js'
import type { PrismaClient } from '@prisma/client'
import type { WsScope } from '@nessie/schemas'

/** A compose Cancel is a UI dismissal, never an answer to the model. */
export const isMailComposeCancel = (card: LoadedAgentCard, actionKey: string): boolean => {
  const spec = AgentCardSpecSchema.safeParse(card.spec)
  return spec.success && spec.data.service?.key === 'mail' && actionKey === 'cancel'
    && spec.data.actions.some((action) => action.key === actionKey && !action.submits && !action.collectsValues)
}

export const cancelMailComposeCard = async (
  deps: {
    prisma: PrismaClient
    realtimeHub: { publishWs: (scopes: WsScope[], input: { data: unknown; event: string }) => Promise<unknown> }
    buildChannelRealtimeScopes: (input: {
      channelId: string; organizationId: string; systemChannelType?: string | null; visibility?: string
    }) => WsScope[]
  },
  card: LoadedAgentCard,
  actorContext: AuthorizedActionContext,
): Promise<boolean> => {
  // Compose cards deliberately never suspend an agent. Fail closed for a
  // malformed waiting card rather than leave a parked run behind.
  if (card.waitRunId) return false
  const claimed = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM agent_cards WHERE id = ${card.id}::uuid FOR UPDATE`
    const current = await tx.agentCard.findUnique({ where: { id: card.id }, select: { resolvedActionKey: true } })
    if (current?.resolvedActionKey === 'send') return false
    const result = await claimOpenAgentCard(tx, card, {
      status: 'cancelled', resolvedActionKey: 'cancel', resolvedAt: new Date(),
      resolvedByUserId: actorContext.actor.actorId,
    })
    if (result) await emitAuditEvent(tx, {
      action: 'agent_card.dismissed', actorContext, outcome: 'success',
      resourceType: 'agent_card', resourceId: card.id, metadata: { actionKey: 'cancel' },
    })
    return result
  })
  if (!claimed) return false
  await Promise.resolve().then(() => deps.realtimeHub.publishWs(deps.buildChannelRealtimeScopes({
    channelId: card.channelId, organizationId: card.organizationId,
    systemChannelType: card.channel.systemChannelType, visibility: card.channel.visibility,
  }), { event: 'card.updated', data: { cardId: card.id, messageId: card.messageId,
    status: 'cancelled', threadId: parseThreadId(card.threadId) } })).catch(() => undefined)
  return true
}

import type { PrismaClient } from '@prisma/client'
import { mailAutomationTeamSettings, resolveMailAutomationAction, type RunExecuteJobPayload } from '@nessie/schemas'
import { QueueRetryAfterError } from '@nessie/runtime'
import { commsAgentRoleAuthorized, commsMailboxAgentAuthority, findChannelResponder } from '@nessie/team-admin'

import { isClientsReplyRun } from './clients-reply-setup.js'
import type { RunContext } from './types.js'

/**
 * Last-moment admission for a customer's wake that waited in the queue or
 * behind another run (docs/plans/2026-09-28-comms/meta-channel-agents.md §6).
 * When the run starts, a person may have taken the conversation, it may have
 * been paused, every customer message may have been answered, or the agent may
 * no longer answer the channel: the run then ends before the model is asked
 * anything, quietly, as a queued scheduled run whose authority lapsed does.
 */
export const revalidateClientsReplyRunAdmission = async (
  prisma: PrismaClient,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
): Promise<'admitted' | 'cancelled'> => {
  if (!isClientsReplyRun(payload.actorContext)) return 'admitted'
  const actor = payload.actorContext
  const payer = actor.actionContext.billingOrigin?.userId
  if (actor.actor.actorType !== 'agent' || actor.actor.actorId !== context.agent.id
    || actor.actionContext.effectiveUserId || !payer) return 'cancelled'
  const conversationId = context.commsConversationId
  if (!conversationId) return 'cancelled'
  const [conversation, owed] = await Promise.all([
    prisma.commsConversation.findUnique({
      where: { id: conversationId },
      select: {
        assignedUserId: true, automationPausedAt: true,
        organizationId: true,
        streams: { select: { stream: { select: {
          providerFolderId: true, mailAutomationExcluded: true,
          messages: { where: { kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
            select: { id: true }, take: 1 }, endpoint: { select: {
          id: true, organizationId: true, teamId: true, provider: true,
          mailboxConnection: { select: { mailAutomationSettings: true } },
        } } } } } },
      },
    }),
    prisma.commsMessage.count({
      where: { conversationId, kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
    }),
  ])
  if (!conversation || conversation.assignedUserId || conversation.automationPausedAt || owed === 0) {
    return 'cancelled'
  }
  for (const { stream } of conversation.streams) {
    const endpoint = stream.endpoint
    if (stream.messages.length === 0) continue
    if (endpoint.organizationId !== actor.tenant.organizationId
      || endpoint.teamId !== actor.tenant.teamId) continue
    const responder = await findChannelResponder(prisma, endpoint.id)
    if (responder?.agentId !== context.agent.id || responder.grantorUserId !== payer) continue
    if (endpoint.provider === 'email') {
      const action = resolveMailAutomationAction(endpoint.mailboxConnection?.mailAutomationSettings,
        endpoint.teamId, [stream.providerFolderId ?? 'INBOX'], { automationExcluded: stream.mailAutomationExcluded })
      if (action === 'none' || mailAutomationTeamSettings(endpoint.mailboxConnection?.mailAutomationSettings,
        endpoint.teamId)?.routingTriggerIds[action] || (action !== 'inherit' && action !== context.agent.id)) continue
      const authority = await commsMailboxAgentAuthority(prisma, { endpointId: endpoint.id, agentId: context.agent.id })
      if (authority === 'unavailable') throw new QueueRetryAfterError('Mail delegation authority unavailable', 60_000)
      if (authority === 'allowed') return 'admitted'
    } else if (await commsAgentRoleAuthorized(prisma, {
      endpointId: endpoint.id, grantedByUserId: payer, organizationId: endpoint.organizationId,
    })) return 'admitted'
  }
  return 'cancelled'
}

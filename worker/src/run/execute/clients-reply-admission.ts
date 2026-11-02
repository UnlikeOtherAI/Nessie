import { prepareClientsAnswerSource } from '../../control/clients-answer-source.js'
import { readClientsRunAuthoritySource } from '../../control/clients-run-authority-binding.js'
import type { PrismaClient } from '@prisma/client'
import { clientsResponderOwnsMailArrival, type RunExecuteJobPayload } from '@nessie/schemas'
import { QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import { prepareCommsAgentEndpointAuthority, CommsSourceAuthorityError, findChannelResponder } from '@nessie/team-admin'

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
  humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<'admitted' | 'cancelled'> => {
  if (!isClientsReplyRun(payload.actorContext)) return 'admitted'
  const source = await readClientsRunAuthoritySource(prisma, { runId: context.run.id, agentId: context.agent.id,
    organizationId: context.channel.organizationId, threadId: context.run.threadId })
  const binding = source?.binding ?? null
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
      if (!clientsResponderOwnsMailArrival(endpoint.mailboxConnection?.mailAutomationSettings, endpoint.teamId,
        stream.providerFolderId ?? 'INBOX', context.agent.id, stream.mailAutomationExcluded)) continue
    }
    try {
      const authority = await prepareCommsAgentEndpointAuthority(prisma, { endpointId: endpoint.id,
        organizationId: endpoint.organizationId, teamId: endpoint.teamId, agentId: context.agent.id,
        expectedBinding: binding },
      { humanAuthority: humanAuthorityAdmission, assuranceResolver: humanAuthorityAdmission?.assuranceResolver })
      if (!await authority(prisma)) continue
      const question = source ? await prisma.commsQuestion.findFirst({ where: {
        answerKickoffMessageId: source.messageId, conversationId, agentId: context.agent.id },
    select: { id: true } }) : null
      if (question) {
        const answer = await prepareClientsAnswerSource(prisma, { questionId: question.id,
          organizationId: endpoint.organizationId, teamId: endpoint.teamId },
        { humanAuthority: humanAuthorityAdmission, assuranceResolver: humanAuthorityAdmission?.assuranceResolver })
        if (!answer || !await answer(prisma)) continue
      }
      return 'admitted'
    } catch (error) {
      if (!(error instanceof CommsSourceAuthorityError)) throw error
      if (error.status === 'unavailable') throw new QueueRetryAfterError('Channel authority unavailable', 60_000)
    }
  }
  return 'cancelled'
}

import { prepareClientsAnswerSource } from '../../control/clients-answer-source.js'
import { readClientsRunAuthoritySource } from '../../control/clients-run-authority-binding.js'
import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE, clientsResponderOwnsMailArrival, type RunExecuteJobPayload } from '@nessie/schemas'
import { isJsonRecord, QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import {
  CommsQuestionError, CommsSourceAuthorityError, findChannelResponder, prepareCommsAgentEndpointAuthority,
  prepareCommsQuestionReplyAuthority, resolveRunTriggerDelivery,
} from '@nessie/team-admin'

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
  const lineage = await resolveRunTriggerDelivery(prisma, { runId: context.run.id, agentId: context.agent.id,
    organizationId: context.channel.organizationId, threadId: context.run.threadId })
  const delivery = lineage ? await prisma.agentTriggerDelivery.findFirst({ where: {
    id: lineage.triggerDeliveryId, triggerId: lineage.triggerId, source: 'clients.reply', status: 'delivered',
    trigger: { enabled: true, status: 'active' },
  }, select: { payload: true } }) : null
  if (lineage && (!delivery || !isJsonRecord(delivery.payload)
    || delivery.payload['conversationId'] !== context.commsConversationId
    || typeof delivery.payload['endpointId'] !== 'string')) return 'cancelled'
  const boundEndpoint = delivery && isJsonRecord(delivery.payload) ? delivery.payload['endpointId'] : null
  const source = await readClientsRunAuthoritySource(prisma, { runId: context.run.id, agentId: context.agent.id,
    organizationId: context.channel.organizationId, threadId: context.run.threadId })
  const binding = source?.binding ?? null
  const actor = payload.actorContext
  const payer = actor.actionContext.billingOrigin?.userId
  if (actor.actor.actorType !== 'agent' || actor.actor.actorId !== context.agent.id
    || actor.actionContext.effectiveUserId || !payer) return 'cancelled'
  const conversationId = context.commsConversationId
  if (!conversationId) return 'cancelled'
  // A `return_at` wake (docs/standards/clients-records.md) follows the agent's own reply, so nothing is owed by then.
  const returnVisit = source ? await prisma.commsRecordEntry.findFirst({ where: {
    wakeKickoffMessageId: source.messageId, conversationId, agentId: context.agent.id, kind: 'return_at',
    status: 'woke' }, select: { id: true } }) : null
  const owedWhere = { kind: 'inbound' as const, importedAt: null, noReplyNeededAt: null,
    ...(returnVisit ? {} : { repliedAt: null }) }
  const [conversation, owed] = await Promise.all([
    prisma.commsConversation.findUnique({
      where: { id: conversationId },
      select: {
        assignedUserId: true, automationPausedAt: true, replyOwnerAgentId: true,
        organizationId: true,
        streams: { select: { stream: { select: {
          providerFolderId: true, mailAutomationExcluded: true,
          messages: { where: owedWhere, select: { id: true }, take: 1 }, endpoint: { select: {
          id: true, organizationId: true, teamId: true, provider: true,
          mailboxConnection: { select: { mailAutomationSettings: true } },
          gmailConnection: { select: { mailAutomationSettings: true } },
        } } } } } },
      },
    }),
    prisma.commsMessage.count({ where: { conversationId, ...owedWhere } }),
  ])
  if (!conversation || conversation.assignedUserId || conversation.automationPausedAt || owed === 0
    || conversation.replyOwnerAgentId && conversation.replyOwnerAgentId !== context.agent.id) {
    return 'cancelled'
  }
  for (const { stream } of conversation.streams) {
    const endpoint = stream.endpoint
    if (stream.messages.length === 0 || boundEndpoint && endpoint.id !== boundEndpoint) continue
    if (endpoint.organizationId !== actor.tenant.organizationId
      || endpoint.teamId !== actor.tenant.teamId) continue
    const responder = await findChannelResponder(prisma, endpoint.id)
    if (responder?.agentId !== context.agent.id || responder.grantorUserId !== payer) continue
    if (endpoint.provider === 'email') {
      if (!clientsResponderOwnsMailArrival(endpoint.mailboxConnection?.mailAutomationSettings
        ?? endpoint.gmailConnection?.mailAutomationSettings, endpoint.teamId,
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
      select: { id: true, answerRecoveryRunId: true, streamId: true, inboundMessageId: true,
        conversationRevision: true, sendFenceRevision: true } }) : null
      if (question) {
        const deps = {
          humanAuthority: humanAuthorityAdmission, assuranceResolver: humanAuthorityAdmission?.assuranceResolver,
        }
        if (question.answerRecoveryRunId === context.run.id) {
          const release = await prepareCommsQuestionReplyAuthority(prisma, { organizationId: endpoint.organizationId,
            agentId: context.agent.id, runId: context.run.id, purpose: CLIENTS_REPLY_PURPOSE, conversationId,
            receipt: { c: conversationId, s: question.streamId, m: question.inboundMessageId,
              r: question.conversationRevision + 1, f: question.sendFenceRevision + 1 },
          }, deps)
          if (!release || !await prisma.$transaction(tx => release(tx))) continue
        } else {
          const answer = await prepareClientsAnswerSource(prisma, { questionId: question.id,
            organizationId: endpoint.organizationId, teamId: endpoint.teamId }, deps)
          if (!answer || !await answer(prisma)) continue
        }
      }
      return 'admitted'
    } catch (error) {
      if (error instanceof CommsQuestionError ? error.httpStatus === 503
        : error instanceof CommsSourceAuthorityError && error.status === 'unavailable') {
        throw new QueueRetryAfterError('Channel authority unavailable', 60_000)
      }
      if (!(error instanceof CommsQuestionError || error instanceof CommsSourceAuthorityError)) throw error
    }
  }
  return 'cancelled'
}

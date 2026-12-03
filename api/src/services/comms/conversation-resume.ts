import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_AGENT_WAKE_TOPIC,
  CommsAgentWakeJobPayloadSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { countChannelResponders, lockCommsConversation, lockClientsEmailTakeover } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { loadCommsConversationAccess } from './access.js'
import { CommsConversationChangeError } from './conversation-changes.js'

type ResumeOutcome = { revision: number } | 'changed' | 'no_responder'

/** Resume the channel agent and wake it when a customer is still waiting. */
export const resumeCommsConversationAutomation = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, conversationId: string, expectedRevision: number,
) => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canClaim) {
    throw new CommsConversationChangeError(404, 'NOT_FOUND', 'Conversation not found')
  }
  const endpointIds = access.conversation.streams.map((link) => link.stream.endpointId)
  // Under the locks every Clients writer takes, in one transaction: the
  // assignee (kept as the previous one), the pause, its reason and detail
  // are cleared; the revision and send fence advance; and the agent is woken
  // when a customer message is still owed an answer.
  const outcome = await prisma.$transaction(async (tx): Promise<ResumeOutcome> => {
    await lockCommsConversation(tx, conversationId)
    await lockClientsEmailTakeover(tx, conversationId)
    const responders = await countChannelResponders(tx, { endpointIds })
    if (responders === 0) return 'no_responder'
    const current = await tx.commsConversation.findFirst({
      where: { id: conversationId, organizationId: actor.tenant.organizationId },
      select: { revision: true, assignedUserId: true, automationPausedAt: true, replyOwnerAgentId: true },
    })
    if (!current || current.revision !== expectedRevision) return 'changed'
    // Nothing is paused and nobody holds it: automatic replies are already on.
    if (!current.assignedUserId && !current.automationPausedAt && !current.replyOwnerAgentId) {
      return { revision: current.revision }
    }
    await tx.commsConversation.update({
      where: { id: conversationId },
      data: {
        assignedUserId: null,
        replyOwnerAgentId: null,
        previousAssignedUserId: current.assignedUserId,
        automationPausedAt: null,
        automationPausedReason: null,
        automationPausedDetail: null,
        revision: { increment: 1 },
        sendFenceRevision: { increment: 1 },
      },
    })
    const revision = current.revision + 1
    await tx.commsActivity.create({ data: {
      organizationId: actor.tenant.organizationId,
      conversationId,
      actorUserId: actor.actor.actorId,
      kind: 'automation_resumed',
      detail: { previousAssignedUserId: current.assignedUserId },
    } })
    const owed = await tx.commsMessage.count({
      where: { conversationId, kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
    })
    if (owed > 0) {
      await enqueueQueueJob(tx, {
        topic: COMMS_AGENT_WAKE_TOPIC,
        payload: CommsAgentWakeJobPayloadSchema.parse({ conversationId }),
        idempotencyKey: `comms-agent-wake:${conversationId}:${revision}`,
      })
    }
    return { revision }
  })
  if (outcome === 'no_responder') {
    throw new CommsConversationChangeError(409, 'NO_RESPONDER', 'No agent answers this channel')
  }
  if (outcome === 'changed') {
    throw new CommsConversationChangeError(409, 'CONVERSATION_CHANGED', 'The conversation changed; reload it')
  }
  return outcome
}

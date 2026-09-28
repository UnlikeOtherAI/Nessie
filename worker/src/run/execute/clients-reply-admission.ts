import type { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { COMMS_RESPONDER_MODES } from '@nessie/team-admin'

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
  const conversationId = context.commsConversationId
  if (!conversationId) return 'cancelled'
  const [conversation, owed] = await Promise.all([
    prisma.commsConversation.findUnique({
      where: { id: conversationId },
      select: {
        assignedUserId: true, automationPausedAt: true,
        streams: { select: { stream: { select: { endpointId: true } } } },
      },
    }),
    prisma.commsMessage.count({
      where: { conversationId, kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
    }),
  ])
  if (!conversation || conversation.assignedUserId || conversation.automationPausedAt || owed === 0) {
    return 'cancelled'
  }
  const responder = await prisma.commsEndpointAgentAccess.count({
    where: {
      agentId: context.agent.id,
      endpointId: { in: conversation.streams.map(({ stream }) => stream.endpointId) },
      mode: { in: [...COMMS_RESPONDER_MODES] },
    },
  })
  return responder > 0 ? 'admitted' : 'cancelled'
}

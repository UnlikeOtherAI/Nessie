import type { PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { conversationPlaceFacts } from './run-conversation-note.js'
import { ticketCardExchangeFacts } from './ticket-card-exchange-facts.js'
import type { RunContext } from './types.js'

/**
 * Everything a run is told about the conversation it is in, as one run fact
 * after the cached prefix: what reports here, and the ticket whose card this
 * exchange is under. Both are assembled by the platform, so this is read
 * before the person's own turn opens (`openRunRequestedReads`).
 */
export const runConversationFacts = async (
  prisma: PrismaClient,
  context: RunContext,
  turn: {
    payload: RunExecuteJobPayload
    liveRequester: boolean
    viewer: DisclosureViewer
    isHandoffTurn: boolean
    admission: { clientsReply: boolean; confined: boolean }
  },
): Promise<string | null> => {
  const { payload, liveRequester, viewer, isHandoffTurn, admission } = turn
  const place = await conversationPlaceFacts(prisma, context, {
    interactive: payload.interactive === true,
    requesterUserId: liveRequester ? payload.actorContext.actor.actorId : null,
    readerUserId: viewer.kind === 'user' ? viewer.userId : null,
    run: { isHandoffTurn, clientsReply: admission.clientsReply, confined: admission.confined },
  })
  const card = await ticketCardExchangeFacts(prisma, context, {
    liveRequester, payload, viewer, handoff: isHandoffTurn, admission,
  })
  return [place, card].filter(Boolean).join('\n') || null
}

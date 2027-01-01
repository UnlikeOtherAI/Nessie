import type { PrismaClient } from '@prisma/client'
import { AGENT_CONVERSATION_MOVE_TOOL_ID, type DisclosureViewer } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { readOwnTurnMessages } from '../pa-tools/own-chat-turn.js'
import { projectLeadFacts } from './project-lead-facts.js'
import { conversationPlaceFacts } from './run-conversation-note.js'
import { ticketCardExchangeFacts } from './ticket-card-exchange-facts.js'
import type { RunContext } from './types.js'

/**
 * Everything a run is told about the conversation it is in, as one run fact
 * after the cached prefix: what reports here, the ticket whose card this
 * exchange is under, and what the project it belongs to is waiting for. All are
 * assembled by the platform, so this is read before the person's own turn
 * opens (`openRunRequestedReads`).
 */
export const runConversationFacts = async (
  prisma: PrismaClient,
  context: RunContext,
  turn: {
    payload: RunExecuteJobPayload
    liveRequester: boolean
    viewer: DisclosureViewer
    isHandoffTurn: boolean
    admission: { clientsReply: boolean; confined: boolean; selectedOperationIds: ReadonlySet<string> | null }
    /** What toolset assembly left this run holding. */
    resolvedToolIds: ReadonlySet<string>
  },
): Promise<{ text: string | null; offerMove: boolean }> => {
  const { payload, liveRequester, viewer, isHandoffTurn, admission, resolvedToolIds } = turn
  const { actor, actionContext } = payload.actorContext
  const own = actor.actorType === 'user' && !actionContext.purpose
    && (!actionContext.effectiveUserId || actionContext.effectiveUserId === actor.actorId)
  const selected = !admission.selectedOperationIds
    || admission.selectedOperationIds.has(AGENT_CONVERSATION_MOVE_TOOL_ID)
  // The tool refuses a replay nobody or somebody else pressed (`personsOwnChatTurn`), so it is not
  // offered there. A connected app's message is the person's, so its turn is offered it.
  const replays = Boolean(context.run.continuationOfRunId || context.run.restartOfRunId)
  const mayMove = replays ? payload.resumedByUserId === actor.actorId
    : payload.resumedByUserId === undefined || payload.resumedByUserId === actor.actorId
  const place = await conversationPlaceFacts(prisma, context, {
    interactive: payload.interactive === true,
    requesterUserId: liveRequester ? actor.actorId : null,
    readerUserId: viewer.kind === 'user' ? viewer.userId : null,
    hasMoveTool: own && mayMove && selected && resolvedToolIds.has(AGENT_CONVERSATION_MOVE_TOOL_ID),
    ownsTurn: async () => Boolean(await readOwnTurnMessages(prisma, {
      id: context.run.id, threadId: context.run.threadId, messageId: payload.messageId,
      batchMessageIds: payload.batchMessageIds, resumedByUserId: payload.resumedByUserId,
    }, context.agent.id, actor.actorId)),
    run: { isHandoffTurn, clientsReply: admission.clientsReply, confined: admission.confined },
  })
  const card = await ticketCardExchangeFacts(prisma, context, {
    liveRequester, payload, viewer, handoff: isHandoffTurn, admission,
  })
  const project = await projectLeadFacts(prisma, context, {
    uoaMembershipVerified: Boolean(actionContext.uoaIdentity),
    ...(liveRequester && own && !actionContext.ticketWorkId ? { requesterId: actor.actorId } : {}),
    liveRequester, confined: admission.confined || admission.clientsReply || isHandoffTurn,
    holds: (toolId) => resolvedToolIds.has(toolId)
      && (!admission.selectedOperationIds || admission.selectedOperationIds.has(toolId)),
  })
  return { text: [place.text, card, project].filter(Boolean).join('\n') || null, offerMove: place.offerMove }
}

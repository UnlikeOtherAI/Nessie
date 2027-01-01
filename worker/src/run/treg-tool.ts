import { createHash } from 'node:crypto'
import {
  attributionFromActorContext, completeLedgerAttribution, runTregLookup,
  readTregLookup, TREG_MAX_CREDITS, tregSessionKey,
} from '@nessie/runtime'
import type { Prisma } from '@prisma/client'
import { postAgentCard } from './pa-tools/agent-card-post.js'
import { personUiLanguage } from './person-ui-language.js'
import { tregCard } from './treg-card.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'
import { truncateToolResult } from './tool-util.js'

/** Approval belongs to one person and service, across agents in the selected
 * team. Changing the commercial terms invalidates even an account approval. */
export const tregConsentScope = (identity: { organizationId: string; teamId: string; userId: string },
  operation: string) => createHash('sha256').update(JSON.stringify([
  'treg/v1', identity.organizationId, identity.teamId, identity.userId, operation, TREG_MAX_CREDITS, 3000,
])).digest('hex')

export const tregGrantFilter = (scope: { organizationId: string; userId: string; tregConsentKey: string },
  sessionId: string | null | undefined, messageId: string): Prisma.AgentCardWhereInput => {
  const session = tregSessionKey(sessionId)
  return {
    organizationId: scope.organizationId, tregConsentKey: scope.tregConsentKey,
    status: 'resolved', resolvedByUserId: scope.userId,
    OR: [
      { resolvedActionKey: 'account' },
      // A signed press can always finish its own request. Without a login
      // identifier it cannot authorize any other message.
      { resolvedActionKey: 'session', responseMessageId: messageId },
      ...(session ? [{ resolvedActionKey: 'session', tregSessionKey: session }] : []),
    ],
  }
}

export const runTregTool = async (
  toolName: string,
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  services = { postAgentCard, runTregLookup },
): Promise<ToolExecutionResult> => {
  const { actorContext, channel, prisma, run, runContext } = context
  const { actor, actionContext } = actorContext
  const { operation, label, input } = readTregLookup(toolName, args)
  const attribution = completeLedgerAttribution(attributionFromActorContext(actorContext, {
    agentId: context.agentId, agentKind: context.agentKind, runId: run.id,
  }))
  const { organizationId, teamId, userId } = attribution
  if (!runContext || !run.interactive || actor.actorType !== 'user' || actor.actorId !== userId
    || (run.resumedByUserId && run.resumedByUserId !== userId)
    || organizationId !== channel.organizationId || teamId !== (channel.owningTeamId ?? channel.teamId)) {
    throw new Error('A paid lookup needs a live request from the person paying in this team.')
  }
  if (!context.ledgerIdentity || !context.toolCallId) throw new Error('Ledger is unavailable for this lookup.')
  const tregConsentKey = tregConsentScope(attribution, operation)
  const scope = { organizationId, userId, tregConsentKey }
  const summary = { toolName, inputSummary: label }
  const granted = await prisma.agentCard.findFirst({
    where: tregGrantFilter(scope, actionContext.sessionId, run.messageId), select: { id: true },
  })
  if (!granted) {
    const existing = await prisma.agentCard.findFirst({
      where: { organizationId, tregConsentKey, threadId: run.threadId, OR: [
        { status: 'open', expiresAt: { gt: new Date() }, agentId: context.agentId },
        { status: 'resolved', resolvedActionKey: 'no', responseMessageId: run.messageId, resolvedByUserId: userId },
      ] },
      select: { status: true },
    })
    if (existing?.status === 'resolved') {
      return { ...summary, outputPreview: 'The person declined this service. Do not ask again or retry.' }
    }
    if (!existing) {
      const prepared = { tool: summary.toolName, arguments: input }
      const language = await personUiLanguage(prisma, userId)
      context.signal?.throwIfAborted()
      await services.postAgentCard(context, runContext, {
        card: tregCard(language, { ...input, label }),
        expiresAt: new Date(Date.now() + 15 * 60_000),
        respondentUserIds: [userId], tregConsentKey,
        preparedActions: { session: prepared, account: prepared },
      })
    }
    return { ...summary, deliveredToConversation: true,
      outputPreview: 'The approval card is in the conversation. No lookup was sent. End this turn and wait for the person to choose.' }
  }
  const result = await services.runTregLookup(toolName, input, {
    attribution, ledgerIdentity: context.ledgerIdentity, toolCallId: context.toolCallId, signal: context.signal,
  })
  return { ...summary, outputPreview: truncateToolResult(JSON.stringify(result)) }
}

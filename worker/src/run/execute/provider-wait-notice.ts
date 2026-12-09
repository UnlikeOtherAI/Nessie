import type { AgentRunNotice, RunExecuteJobPayload } from '@nessie/schemas'
import { alertCardRespondents } from '../mention-alerts.js'
import { createAgentMessage } from './agent-message.js'
import { publishMessageCreated } from './realtime.js'
import { buildScopes } from './scopes.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const NOTICE: AgentRunNotice = { version: 1, partial: false, key: 'provider_wait' }
/** Shown by a reader that predates the notice key. */
const FALLBACK = 'The model service has been too busy to answer for over two hours. '
  + 'I am still waiting and will carry on by myself; Stop ends the wait.'

/**
 * Tell the person a run works for, once, that it has been waiting on a busy
 * model service for two hours (`LONG_PROVIDER_WAIT_MS`): one notice in the
 * run's own conversation and a durable alert pointing at it, as a DeepWater
 * notice reaches its requester. Nothing stops; the run keeps waiting. A run
 * nobody started (a schedule, an event) tells the agent's owner.
 */
export const tellLongProviderWait = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
): Promise<void> => {
  const message = await createAgentMessage(deps.prisma, context, {
    agentId: context.agent.id,
    content: FALLBACK,
    metadata: { agentPresentationNotice: NOTICE },
    role: 'assistant',
    threadId: context.run.threadId,
    ...(context.replyRootMessageId ? { rootMessageId: context.replyRootMessageId } : {}),
  })
  const restricted = message.basis.length > 0
  await publishMessageCreated(deps.realtimeTransport, context, {
    content: restricted ? '' : message.content, messageId: message.id, role: 'assistant',
    ...(restricted ? { restricted: true } : {}),
  })
  const person = payload.actorContext.actionContext.effectiveUserId ?? context.agent.ownerUserId ?? null
  if (!person) return
  await alertCardRespondents(deps, {
    actorAgentId: context.agent.id,
    channelId: context.channel.id,
    durableEventKey: `provider-wait:${context.run.id}:${message.id}`,
    messageCreatedAt: message.createdAt,
    messageId: message.id,
    organizationId: context.channel.organizationId,
    recipientUserIds: [person],
    scopes: buildScopes(context),
    threadId: context.run.threadId,
  })
}

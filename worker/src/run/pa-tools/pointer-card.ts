import type { Prisma } from '@prisma/client'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/**
 * A card the server posts in the run's conversation: one agent message whose
 * metadata is only a pointer, parsed by the pointer's own schema, never
 * written by the model (docs/standards/agent-cards.md). Each reader's card
 * reads the thing back through their own access. The text says the same in
 * words, for search, notifications and the agent's own transcript, and is
 * stamped like any agent message. Nothing is posted on a run with no
 * conversation.
 */
export const postPointerCard = async (
  context: BuiltinToolRuntimeContext,
  card: { content: string; metadata: Record<string, unknown> },
): Promise<{ messageId: string } | null> => {
  const runContext = context.runContext
  if (!runContext) return null
  const message = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId,
    content: card.content,
    metadata: card.metadata as unknown as Prisma.InputJsonValue,
    role: 'assistant',
    threadId: context.run.threadId,
    ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
  })
  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, message.createdAt)
    : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: message.content,
    messageId: message.id,
    role: 'assistant',
    ...(message.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })
  return { messageId: message.id }
}

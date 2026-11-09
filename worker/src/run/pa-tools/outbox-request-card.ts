import type { Prisma } from '@prisma/client'
import { OutboxRequestRefMessageMetadataSchema } from '@nessie/schemas'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/**
 * The one card a request gets in the conversation it came from
 * (docs/standards/clients-outbox.md → "Doorways"). It carries the request's id
 * only (`outboxRequestRef`); every reader's card reads the request back
 * through their own access, so its counts are never a snapshot. The text is
 * the same thing in words, for search, notifications and the agent's own
 * transcript — and the id a sent-back note is answered against.
 */
export const postOutboxRequestCard = async (
  context: BuiltinToolRuntimeContext,
  request: { id: string; title: string },
): Promise<{ messageId: string } | null> => {
  const runContext = context.runContext
  if (!runContext) return null
  const message = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId,
    content: `Prepared messages for “${request.title}” wait in Clients › Outbox for a person to review and send `
      + `(request ${request.id}).`,
    metadata: OutboxRequestRefMessageMetadataSchema.parse({
      outboxRequestRef: { requestId: request.id, schemaVersion: 1 },
    }) as unknown as Prisma.InputJsonValue,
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

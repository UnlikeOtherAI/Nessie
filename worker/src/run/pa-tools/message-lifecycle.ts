import type { MessageReaction, Prisma } from '@prisma/client'
import { messageReactionEvent, type PgRealtimeTransport } from '@nessie/runtime'
import { parseThreadId } from '@nessie/schemas'
import { buildRealtimeScopesForChannel } from './message-destination.js'

export const MESSAGE_LIFECYCLE_TARGET_SELECT = {
  id: true, threadId: true,
  thread: { select: { channelId: true, channel: { select: {
    id: true, organizationId: true, systemChannelType: true,
  } } } },
} satisfies Prisma.MessageSelect

type MessageLifecycleTarget = Prisma.MessageGetPayload<{ select: typeof MESSAGE_LIFECYCLE_TARGET_SELECT }>
type LifecyclePublisher = Pick<PgRealtimeTransport, 'publishWs' | 'publishSse'>
const scopesFor = (target: MessageLifecycleTarget) => buildRealtimeScopesForChannel({
  channelId: target.thread.channel.id, organizationId: target.thread.channel.organizationId,
  systemChannelType: target.thread.channel.systemChannelType,
})

/** Committed ids only; neither edited text nor a disclosure decision enters this event. */
export const publishEditedToolMessage = (
  transport: Pick<LifecyclePublisher, 'publishWs'>, target: MessageLifecycleTarget, editedAt: Date,
) => transport.publishWs(scopesFor(target), { event: 'message.updated', data: {
  messageId: target.id, threadId: parseThreadId(target.threadId), editedAt: editedAt.toISOString(),
} })

export const publishDeletedToolMessage = (
  transport: Pick<LifecyclePublisher, 'publishWs'>, target: MessageLifecycleTarget, deletedAt: Date,
) => transport.publishWs(scopesFor(target), { event: 'message.deleted', data: {
  messageId: target.id, threadId: parseThreadId(target.threadId), deletedAt: deletedAt.toISOString(),
} })

export const publishToolMessageReaction = async (
  transport: LifecyclePublisher, target: MessageLifecycleTarget, reaction: MessageReaction, operation: 'upsert' | 'remove',
): Promise<void> => {
  const data = messageReactionEvent(reaction, operation)
  await transport.publishSse(target.threadId, 'message.reaction', data)
  await transport.publishWs(scopesFor(target), { event: 'message.reaction', data })
}

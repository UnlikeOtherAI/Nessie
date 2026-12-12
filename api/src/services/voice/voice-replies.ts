import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { listThreadMessages } from '../message-read-model.js'

/** How many messages back one poll looks. A call speaks the first answer. */
const REPLY_PAGE_SIZE = 20

/**
 * Assistant messages that landed after the hand-off, in both lanes.
 *
 * A run answers in its trigger's reply thread by default, but a run that
 * judged its answer a standalone contribution posts top-level instead. Reading
 * one lane would silently lose the other half of the time, and a lost answer
 * is an answer the call never speaks.
 */
export const readAssistantReplies = async (
  prisma: Parameters<typeof listThreadMessages>[0],
  input: {
    anchor: { createdAt: Date; id: string; rootMessageId: string | null }
    organizationId: string
    threadId: string
    viewerUserId: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    sourceActor?: AuthorizedActionContext
    personDisplays?: LivePersonDisplayResolver
  },
  readMessages = listThreadMessages,
): Promise<{ createdAt: string; messageId: string; text: string }[]> => {
  const shared = {
    after: input.anchor.createdAt.toISOString(),
    limit: REPLY_PAGE_SIZE,
    organizationId: input.organizationId,
    viewerUserId: input.viewerUserId,
    teamId: input.teamId,
    uoaIdentity: input.uoaIdentity,
    ...(input.sourceActor ? { sourceActor: input.sourceActor } : {}),
    ...(input.personDisplays ? { personDisplays: input.personDisplays } : {}),
  }
  const replyRoot = input.anchor.rootMessageId ?? input.anchor.id
  const [topLevel, inReplyThread] = await Promise.all([
    readMessages(prisma, input.threadId, shared),
    readMessages(prisma, input.threadId, { ...shared, rootMessageId: replyRoot }),
  ])

  return [...topLevel.data, ...inReplyThread.data]
    .filter((message) => message.role === 'assistant' && !message.deletedAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, REPLY_PAGE_SIZE)
    .map((message) => ({
      createdAt: message.createdAt,
      messageId: message.id,
      text: message.content,
    }))
}

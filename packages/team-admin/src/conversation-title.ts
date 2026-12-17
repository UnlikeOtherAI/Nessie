import { automaticTitleThreadWhere } from './agent-reported-conversation.js'
import { captureConversationTitleSource } from './conversation-title-source.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  CONVERSATION_TITLE_MAX_CHARS,
  CONVERSATION_TITLE_MAX_WORDS,
  CONVERSATION_TITLE_TOPIC,
  parseAgentId,
  parseChannelId,
  parseThreadId,
  type ConversationTitleJobPayload,
  type UoaSessionIdentity,
  type WsScope,
} from '@nessie/schemas'

/**
 * How a conversation with an agent gets its name
 * (docs/standards/reply-threads.md → "Titles").
 *
 * Two steps, both keyed on structure rather than on what anybody said: the
 * first message that says something names the conversation at once with its
 * own first line, bounded to `CONVERSATION_TITLE_MAX_WORDS`; the same
 * transaction enqueues the `conversation.title` job, which asks the shared
 * model for a short name and swaps it in only while the interim one still
 * stands. A title a person types is theirs: nothing here replaces it.
 */

const ELLIPSIS = '…'

/**
 * One line, at most `CONVERSATION_TITLE_MAX_WORDS` words and
 * `CONVERSATION_TITLE_MAX_CHARS` characters, with any cut shown. Words are
 * whitespace-separated runs — a length bound like the character one, not a
 * reading of the text; a script written without spaces is held by the
 * character bound instead.
 */
export const clipConversationTitle = (value: string): string => {
  const words = value.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const clippedWords = words.length > CONVERSATION_TITLE_MAX_WORDS
  const line = words.slice(0, CONVERSATION_TITLE_MAX_WORDS).join(' ')
  if (line.length > CONVERSATION_TITLE_MAX_CHARS) {
    return `${line.slice(0, CONVERSATION_TITLE_MAX_CHARS - 1).trimEnd()}${ELLIPSIS}`
  }
  return clippedWords ? `${line}${ELLIPSIS}` : line
}

/** A typed title keeps every word the person chose; only its length is bounded. */
export const boundTypedConversationTitle = (value: string): string =>
  value.length <= CONVERSATION_TITLE_MAX_CHARS
    ? value
    : `${value.slice(0, CONVERSATION_TITLE_MAX_CHARS - 1).trimEnd()}${ELLIPSIS}`

/**
 * The title a new conversation carries.
 *
 * Text, not intent: the caller's title, else the first non-empty line of the
 * opening message, clipped (`clipConversationTitle`). The short name the model
 * gives it is a later step, so opening a conversation never waits on one.
 *
 * `null` is "there was nothing to derive", which is a different fact from any
 * particular string: it is what the caller stores as `threads.title` to mean
 * unnamed, and what tells the first-message rule that naming is still open.
 * Returning `DEFAULT_CONVERSATION_TITLE` here instead would collide with a
 * person who typed those very words.
 *
 * One helper for the person's "New conversation" button, their first message
 * and the assistant's `agent_conversation_start`, so all three name things the
 * same way.
 */
export const deriveConversationTitle = (input: {
  message?: string | null | undefined
  title?: string | null | undefined
}): string | null => {
  const given = input.title?.trim()
  if (given) return boundTypedConversationTitle(given)

  const firstLine = (input.message ?? '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .find((line) => line.length > 0)
  if (firstLine) return clipConversationTitle(firstLine)

  return null
}

/** Who the title is made for, when the send carried a signed-in session. */
export type ConversationTitleOrigin = { userId: string; uoaIdentity: UoaSessionIdentity }

const enqueueConversationTitle = async (
  tx: Prisma.TransactionClient,
  input: Omit<ConversationTitleJobPayload, 'origin'> & { origin?: ConversationTitleOrigin | undefined },
): Promise<void> => {
  const payload: ConversationTitleJobPayload = {
    interimTitle: input.interimTitle,
    messageId: input.messageId,
    organizationId: input.organizationId,
    threadId: input.threadId,
    ...(input.origin ? { origin: input.origin } : {}),
    ...(input.requestingUserId ? { requestingUserId: input.requestingUserId } : {}),
    sourceAtSend: input.sourceAtSend ?? 'unknown',
  }
  await enqueueQueueJob(tx, {
    idempotencyKey: `${CONVERSATION_TITLE_TOPIC}:${input.messageId}`,
    payload,
    topic: CONVERSATION_TITLE_TOPIC,
  })
}

/**
 * What a person's top-level message does to the conversation it lands in.
 *
 * Every condition is structural: the thread is a conversation with an agent
 * (`agent_id` set, so a room's General thread is never touched) and the
 * message says something (an attachment-only send leaves the naming to the
 * first message that does). Then one of two cases:
 *
 * - The title is still NULL — the "New conversation" button opened it empty.
 *   This message names it with its own first line, returned so the send's 201
 *   can tell the client. NULL is the whole marker: `DEFAULT_CONVERSATION_TITLE`
 *   is a legal title a person may type. The conditional `updateMany` carries
 *   `title: null` in its WHERE inside the send's own transaction, so a second
 *   message finds a named conversation and two racing first messages cannot
 *   both win.
 * - The title is already the line this message derives and nothing else has
 *   been said — it was started *with* this message, which named it at
 *   creation (`startAgentConversation`). Nothing to write; the short name is
 *   still owed.
 *
 * Either way the `conversation.title` job is enqueued in the same transaction,
 * so a message that rolls back leaves no job, and a conversation named after a
 * message that never committed cannot happen.
 */
export const nameConversationFromMessage = async (
  tx: Prisma.TransactionClient,
  input: {
    content: string
    messageId: string
    organizationId: string
    origin?: ConversationTitleOrigin | undefined
    requestingUserId?: string
    thread: { agentId: string | null; title: string | null }
    threadId: string
  },
): Promise<string | undefined> => {
  if (!input.thread.agentId) return undefined
  const interimTitle = deriveConversationTitle({ message: input.content })
  if (!interimTitle) return undefined

  const job = {
    interimTitle,
    messageId: input.messageId,
    organizationId: input.organizationId,
    origin: input.origin,
    requestingUserId: input.requestingUserId,
    threadId: input.threadId,
  }

  if (input.thread.title === null) {
    const named = await tx.thread.updateMany({
      // Never a workspace or a conversation a source reports into: its label
      // is drawn per reader, and a message could quote what one may not read.
      where: { id: input.threadId, title: null, AND: [automaticTitleThreadWhere(input.threadId)] },
      data: { title: interimTitle },
    })
    if (named.count === 0) return undefined
    const sourceAtSend = await captureConversationTitleSource(tx, { agentId: input.thread.agentId,
      organizationId: input.organizationId, requestingUserId: input.requestingUserId })
    await enqueueConversationTitle(tx, { ...job, sourceAtSend })
    return interimTitle
  }

  if (input.thread.title === interimTitle) {
    const earlier = await tx.message.findFirst({
      where: { threadId: input.threadId, id: { not: input.messageId } },
      select: { id: true },
    })
    if (!earlier) {
      const sourceAtSend = await captureConversationTitleSource(tx, { agentId: input.thread.agentId,
        organizationId: input.organizationId, requestingUserId: input.requestingUserId })
      await enqueueConversationTitle(tx, { ...job, sourceAtSend })
    }
  }
  return undefined
}

/**
 * Swap the interim title for the model's, only while the interim one stands.
 *
 * The guard is the title itself: a rename, a second job or a later message
 * that somehow renamed it all leave a different string behind, and the swap
 * then writes nothing. `true` when this call changed the title.
 */
export const replaceInterimConversationTitle = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { interimTitle: string; threadId: string; title: string },
): Promise<boolean> => {
  if (input.title === input.interimTitle) return false
  const swapped = await prisma.thread.updateMany({
    // A source may have moved in since the interim title: then it stays.
    where: { id: input.threadId, title: input.interimTitle, AND: [automaticTitleThreadWhere(input.threadId)] },
    data: { title: input.title },
  })
  return swapped.count > 0
}

/** Either transport's publish: the API's hub and the worker's share this shape. */
type ConversationRealtime = {
  publishWs: (scopes: WsScope[], input: { data: unknown; event: string }) => Promise<unknown>
}

/**
 * Tell the room a conversation's title changed, so an open header and every
 * list of that agent's conversations refetch it. Content-free and on the
 * room's channel scope only: the refetch is the read that decides who may see
 * the title, and a title never rides the socket to anybody.
 */
export const publishConversationUpdated = async (
  realtime: ConversationRealtime,
  input: { agentId: string; channelId: string; threadId: string },
): Promise<void> => {
  const channelId = parseChannelId(input.channelId)
  await realtime.publishWs([{ kind: 'channel', channelId }], {
    event: 'conversation.updated',
    data: {
      agentId: parseAgentId(input.agentId),
      channelId,
      threadId: parseThreadId(input.threadId),
    },
  })
}

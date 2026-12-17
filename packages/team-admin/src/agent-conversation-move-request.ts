import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { publishMessageEnvelope, type MessageEnvelopePublisher } from '@nessie/runtime'
import { CONVERSATION_REF_SCHEMA_VERSION, ConversationRefMetadataSchema, parseChannelId } from '@nessie/schemas'

import {
  moveConversationUpdates, type MoveConversationActor, type MoveRefusalReason,
} from './agent-conversation-move.js'
import {
  listConversationSources, loadViewerDirectRoom, type ConversationSourceKind,
} from './agent-conversation-sources.js'
import { publishConversationUpdated } from './conversation-title.js'
import { createSystemAuthoredMessage } from './system-authored-message.js'

/**
 * A person's request to move what reports into a conversation
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3), as both
 * doors make it: `POST /api/v1/agents/threads/:threadId/move-updates` and the
 * `agent_conversation_move` tool. One transaction holds the move
 * (`moveConversationUpdates`) and the code-written reference card the
 * destination opens with, which links each conversation the sources came from.
 * Announcing it is the caller's, after commit (`announceConversationMove`).
 */

/** What the card in the destination says; the card itself draws the old conversation, per reader. */
export const MOVED_HERE_CARD_TEXT = 'Updates moved here from this conversation. Its history stays there.'

export type ConversationMoveRequest = {
  actor: MoveConversationActor
  from: { threadId: string } | { sourceIds: string[] }
  to: 'new' | { threadId: string }
  title?: string | undefined
  /**
   * Names this request, so doing it again does nothing new: the tool's is the
   * person's message and its arguments, the route's the client's request id.
   * With `to: 'new'` it fixes the new conversation's id, so a retry finds the
   * conversation the first attempt opened and reports what reports there.
   */
  requestKey?: string | undefined
  /** The one agent DM the move must stay in (the run's own room), when the caller has one. */
  room?: { channelId: string; agentId: string } | undefined
}

export type MovedSource = {
  id: string
  kind: ConversationSourceKind
  /** Null when the person may not read it: name it by its kind. */
  name: string | null
  /** Null on a repeat, which no longer knows where a source was before. */
  fromThreadId: string | null
}

export type ConversationMoveRequestOutcome =
  | {
    kind: 'moved'
    /** True when this request had already been carried out: nothing was written now. */
    repeated: boolean
    channelId: string
    agentId: string
    threadId: string
    created: boolean
    moved: MovedSource[]
    keptBehind: Array<{ id: string; kind: ConversationSourceKind; name: string | null; threadId: string
      reason: 'skip_when_empty' | 'already_there' }>
    /** Reference cards written now in the destination, one per conversation the sources left. */
    referenceCards: Array<{ messageId: string; fromThreadId: string; content: string }>
  }
  | { kind: 'refused'; reason: MoveRefusalReason; sourceId?: string }

/** A UUID-shaped id fixed by its key, so the same key always names the same row. */
export const keyedUuid = (key: string): string => {
  const hex = createHash('sha256').update(key).digest('hex')
  const variant = (8 + (parseInt(hex[16]!, 16) % 4)).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The card in `threadId` that links `fromThreadId`: one, however often sources move between the two. */
const referenceCardId = (threadId: string, fromThreadId: string): string =>
  keyedUuid(`nessie:conversation-move-reference:${threadId}:${fromThreadId}`)

const lockKey = async (tx: Prisma.TransactionClient, key: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
}

/** Thrown inside the transaction to undo a move that left the room the caller is bound to. */
class OutsideRoom extends Error {}

/**
 * The destination opens with a card per conversation the sources left. The
 * card's id is fixed by the pair and taken under a lock on it, so a repeat
 * or a concurrent move between the same two writes it once.
 */
const writeReferenceCards = async (
  tx: Prisma.TransactionClient,
  input: { agentId: string; channelId: string; threadId: string; fromThreadIds: readonly string[] },
): Promise<Array<{ messageId: string; fromThreadId: string; content: string }>> => {
  const written: Array<{ messageId: string; fromThreadId: string; content: string }> = []
  for (const fromThreadId of [...new Set(input.fromThreadIds)].filter((id) => id !== input.threadId)) {
    const messageId = referenceCardId(input.threadId, fromThreadId)
    await lockKey(tx, messageId)
    if (await tx.message.findUnique({ where: { id: messageId }, select: { id: true } })) continue
    await createSystemAuthoredMessage(tx, {
      id: messageId,
      agentId: input.agentId,
      role: 'assistant',
      threadId: input.threadId,
      content: MOVED_HERE_CARD_TEXT,
      metadata: {
        conversationRef: ConversationRefMetadataSchema.parse({
          schemaVersion: CONVERSATION_REF_SCHEMA_VERSION,
          threadId: fromThreadId,
          channelId: input.channelId,
          agentId: input.agentId,
        }),
      },
      followedByUserIds: [],
    })
    written.push({ messageId, fromThreadId, content: MOVED_HERE_CARD_TEXT })
  }
  return written
}

/**
 * A `to: 'new'` request already carried out: the conversation its key names
 * exists. What reports there now is the answer; nothing is written.
 */
const repeatedOutcome = async (
  tx: Prisma.TransactionClient,
  request: ConversationMoveRequest,
  threadId: string,
): Promise<ConversationMoveRequestOutcome | null> => {
  const thread = await tx.thread.findUnique({ where: { id: threadId }, select: { channelId: true } })
  if (!thread) return null
  const room = await loadViewerDirectRoom(tx, thread.channelId, request.actor)
  if (!room || (request.room && (request.room.channelId !== room.channelId || request.room.agentId !== room.agentId))) {
    return { kind: 'refused', reason: 'not_found' }
  }
  const sources = await listConversationSources(tx, { viewer: request.actor, threadId }) ?? []
  return {
    kind: 'moved', repeated: true, channelId: room.channelId, agentId: room.agentId, threadId, created: true,
    moved: sources.filter((source) => source.threadId === threadId)
      .map(({ id, kind, name }) => ({ id, kind, name, fromThreadId: null })),
    keptBehind: [],
    referenceCards: [],
  }
}

/** Move, and open the destination with its reference cards, in one transaction. */
export const requestConversationMove = async (
  prisma: PrismaClient,
  request: ConversationMoveRequest,
): Promise<ConversationMoveRequestOutcome> => {
  try {
    return await prisma.$transaction(async (tx) => {
      const newThreadId = request.to === 'new' && request.requestKey
        ? keyedUuid(`nessie:conversation-move:${request.requestKey}`) : undefined
      if (newThreadId) {
        // Taken before the read it protects: a concurrent retry waits, then finds the conversation.
        await lockKey(tx, newThreadId)
        const repeated = await repeatedOutcome(tx, request, newThreadId)
        if (repeated) return repeated
      }
      const outcome = await moveConversationUpdates(tx, {
        actor: request.actor, from: request.from, to: request.to, title: request.title, newThreadId,
      })
      if (outcome.kind === 'refused') return outcome
      if (request.room && (request.room.channelId !== outcome.channelId || request.room.agentId !== outcome.agentId)) {
        throw new OutsideRoom()
      }
      const referenceCards = await writeReferenceCards(tx, {
        agentId: outcome.agentId, channelId: outcome.channelId, threadId: outcome.threadId,
        fromThreadIds: outcome.moved.map((source) => source.fromThreadId),
      })
      return {
        kind: 'moved', repeated: false, channelId: outcome.channelId, agentId: outcome.agentId,
        threadId: outcome.threadId, created: outcome.created,
        moved: outcome.moved.map(({ id, kind, name, fromThreadId }) => ({ id, kind, name, fromThreadId })),
        keptBehind: outcome.keptBehind,
        referenceCards,
      }
    })
  } catch (error) {
    // Another room's conversation reads as a missing one, as everywhere else.
    if (error instanceof OutsideRoom) return { kind: 'refused', reason: 'not_found' }
    throw error
  }
}

/**
 * Tell the room's open screens after commit: each conversation the move
 * touched changed what reports into it, so its header and the agent's lists
 * refetch (`conversation.updated`, content-free), and the destination's feed
 * gets its reference cards (`message.new`), on the room's channel scope only:
 * an agent DM has one reader. Best effort, like every announcement: the rows
 * are the record and a dropped event costs a refresh.
 */
export const announceConversationMove = async (
  realtime: MessageEnvelopePublisher,
  outcome: Extract<ConversationMoveRequestOutcome, { kind: 'moved' }>,
): Promise<void> => {
  const touched = new Set([outcome.threadId, ...outcome.moved.flatMap((source) =>
    source.fromThreadId ? [source.fromThreadId] : [])])
  for (const threadId of touched) {
    await publishConversationUpdated(realtime, { agentId: outcome.agentId, channelId: outcome.channelId, threadId })
  }
  for (const card of outcome.referenceCards) {
    await publishMessageEnvelope(realtime, [{ kind: 'channel', channelId: parseChannelId(outcome.channelId) }], {
      channelId: outcome.channelId,
      message: { agentId: outcome.agentId, content: card.content, id: card.messageId, role: 'assistant' },
      threadId: outcome.threadId,
    })
  }
}

import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntry, type AuditActorType } from '@nessie/db'
import { publishMessageEnvelope, type MessageEnvelopePublisher } from '@nessie/runtime'
import { CONVERSATION_REF_SCHEMA_VERSION, ConversationRefMetadataSchema, parseChannelId } from '@nessie/schemas'

import {
  moveConversationUpdates, type MoveConversationActor, type MoveConversationUpdatesOutcome, type MoveRefusalReason,
} from './agent-conversation-move.js'
import {
  moveInputHash, nameReceiptSources, readMoveReceipt, receiptRoom, writeMoveReceipt,
} from './agent-conversation-move-receipt.js'
import type { ConversationSourceKind } from './agent-conversation-sources.js'
import { publishConversationUpdated } from './conversation-title.js'
import { createSystemAuthoredMessage } from './system-authored-message.js'

/**
 * A person's request to move what reports into a conversation
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3), as both
 * doors make it: `POST /api/v1/agents/threads/:threadId/move-updates` and the
 * `agent_conversation_move` tool. One transaction holds the move
 * (`moveConversationUpdates`), the code-written reference card the destination
 * opens with, and the request's receipt when it is keyed. Its audit row is
 * written once that has committed; announcing it is the caller's, after commit
 * too (`announceConversationMove`).
 */

/** What the card in the destination says; the card itself draws the old conversation, per reader. */
export const MOVED_HERE_CARD_TEXT = 'Updates moved here from this conversation. Its history stays there.'

/** Who the audit row names and the request it came in on: the door's facts, not the move's. */
export type ConversationMoveAudit = {
  actorType: AuditActorType
  actorId: string
  requestId: string
  via: 'rest' | 'agent_tool'
  /** The connected app whose message asked for the move, when one did. */
  agentCredentialId?: string | undefined
  ipAddress?: string | null | undefined
  userAgent?: string | null | undefined
}

export type ConversationMoveRequest = {
  actor: MoveConversationActor
  from: { threadId: string } | { sourceIds: string[] }
  to: 'new' | { threadId: string }
  title?: string | undefined
  /**
   * Names this request, so doing it again does nothing new: the tool's is the
   * person's message and its arguments, the route's the client's request id.
   * Scoped by the actor. The first attempt leaves a receipt; a repeat with the
   * same input answers from it, and the same key with other input is refused.
   * With `to: 'new'` it also fixes the new conversation's id.
   */
  requestKey?: string | undefined
  /** The one agent DM the move must stay in (the run's own room), when the caller has one. */
  room?: { channelId: string; agentId: string } | undefined
  audit: ConversationMoveAudit
}

export type MovedSource = {
  id: string
  kind: ConversationSourceKind
  /** Null when the person may not read it: name it by its kind. */
  name: string | null
  /** A project's id, only when the person may open it: whoever shows `name` records the project as read. */
  projectId: string | null
  fromThreadId: string
}

export type KeptBehindSource = Omit<MovedSource, 'fromThreadId'> & {
  threadId: string
  reason: 'skip_when_empty' | 'already_there'
}

/** Why a request did not move: the move's own reasons, or a key already used for another request. */
export type ConversationMoveRequestRefusal = MoveRefusalReason | 'request_key_reused'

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
    keptBehind: KeptBehindSource[]
    /** Reference cards written now in the destination, one per conversation the sources left. */
    referenceCards: Array<{ messageId: string; fromThreadId: string; content: string }>
  }
  | { kind: 'refused'; reason: ConversationMoveRequestRefusal; sourceId?: string }

type Tx = Prisma.TransactionClient
type Moved = Extract<ConversationMoveRequestOutcome, { kind: 'moved' }>

/** A UUID-shaped id fixed by its key, so the same key always names the same row. */
export const keyedUuid = (key: string): string => {
  const hex = createHash('sha256').update(key).digest('hex')
  const variant = (8 + (parseInt(hex[16]!, 16) % 4)).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The card in `threadId` that links `fromThreadId`: one, however often sources move between the two. */
const referenceCardId = (threadId: string, fromThreadId: string): string =>
  keyedUuid(`nessie:conversation-move-reference:${threadId}:${fromThreadId}`)

const lockKey = async (tx: Tx, key: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
}

/**
 * The cards a move into `threadId` writes, one per conversation the sources
 * left, in the order their locks are taken: by card id, whatever order the
 * sources came in. Two moves into one conversation from the same two others
 * (A and B into C, and B and A into C) then lock in one order and never wait
 * on each other in a cycle.
 */
export const referenceCardsFor = (
  threadId: string,
  fromThreadIds: readonly string[],
): Array<{ fromThreadId: string; messageId: string }> => [...new Set(fromThreadIds)]
  .filter((id) => id !== threadId)
  .map((fromThreadId) => ({ fromThreadId, messageId: referenceCardId(threadId, fromThreadId) }))
  .sort((a, b) => (a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0))

/**
 * The destination opens with a card per conversation the sources left. The
 * card's id is fixed by the pair and taken under a lock on it, so a repeat
 * or a concurrent move between the same two writes it once.
 */
const writeReferenceCards = async (
  tx: Tx,
  input: { agentId: string; channelId: string; threadId: string; fromThreadIds: readonly string[] },
): Promise<Array<{ messageId: string; fromThreadId: string; content: string }>> => {
  const written: Array<{ messageId: string; fromThreadId: string; content: string }> = []
  for (const { fromThreadId, messageId } of referenceCardsFor(input.threadId, input.fromThreadIds)) {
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
 * The audit row, written once the move has committed: the organisation's audit
 * lock is never waited for with the agent's and the sources' rows held, which
 * a deleted agent or a resumed connected app takes the other way round. Ids
 * only, as both doors always recorded it; no name or title enters the chain. A
 * failure is logged: the updates have moved, so the request must not say they
 * did not.
 */
const auditMove = async (prisma: PrismaClient, request: ConversationMoveRequest, outcome: Moved): Promise<void> => {
  await writeAuditEntry(prisma, {
    organizationId: request.actor.organizationId,
    teamId: request.actor.teamId,
    channelId: outcome.channelId,
    actorType: request.audit.actorType,
    actorId: request.audit.actorId,
    action: 'conversation.updates_moved',
    resourceType: 'thread',
    resourceId: outcome.threadId,
    outcome: 'success',
    metadata: {
      agentId: outcome.agentId,
      channelId: outcome.channelId,
      created: outcome.created,
      fromThreadIds: [...new Set(outcome.moved.map((source) => source.fromThreadId))],
      sourceIds: outcome.moved.map((source) => source.id),
      keptBehindIds: outcome.keptBehind.map((source) => source.id),
      ...(request.audit.agentCredentialId
        ? { agentCredentialId: request.audit.agentCredentialId, via: 'mcp_agent_credential' }
        : { via: request.audit.via }),
    },
    requestId: request.audit.requestId,
    ipAddress: request.audit.ipAddress ?? null,
    userAgent: request.audit.userAgent ?? null,
  }).catch((error: unknown) => {
    console.error('[conversations] a conversation move was not audited', error)
  })
}

/**
 * A keyed request already carried out: its receipt says what it did. The
 * sources are named under the reader's access now; nothing is written.
 */
const repeatedOutcome = async (
  tx: Tx,
  request: ConversationMoveRequest,
  key: string,
): Promise<ConversationMoveRequestOutcome | null> => {
  const receipt = await readMoveReceipt(tx, request.actor.userId, key)
  if (!receipt) return null
  if (receipt.inputHash !== moveInputHash(request)) return { kind: 'refused', reason: 'request_key_reused' }
  const verdict = await receiptRoom(tx, receipt, request.actor, request.room)
  if (verdict.kind === 'refused') return verdict
  const named = await nameReceiptSources(tx, verdict.room, request.actor, receipt)
  return {
    kind: 'moved', repeated: true, channelId: verdict.room.channelId, agentId: verdict.room.agentId,
    threadId: verdict.threadId, created: receipt.created,
    moved: receipt.moved.map((source) => ({ ...named.get(source.id)!, fromThreadId: source.fromThreadId })),
    keptBehind: receipt.keptBehind.map((source) => ({ ...named.get(source.id)!, threadId: source.threadId,
      reason: source.reason })),
    referenceCards: [],
  }
}

const requestOutcome = (
  moved: Extract<MoveConversationUpdatesOutcome, { kind: 'moved' }>,
  referenceCards: Moved['referenceCards'],
): Moved => ({
  kind: 'moved', repeated: false, channelId: moved.channelId, agentId: moved.agentId,
  threadId: moved.threadId, created: moved.created,
  moved: moved.moved.map(({ id, kind, name, projectId, fromThreadId }) =>
    ({ id, kind, name, projectId, fromThreadId })),
  keptBehind: moved.keptBehind.map(({ id, kind, name, projectId, threadId, reason }) =>
    ({ id, kind, name, projectId, threadId, reason })),
  referenceCards,
})

/** Move, open the destination with its reference cards, and keep its receipt, in one transaction. */
const writeRequestedMove = async (
  tx: Tx, request: ConversationMoveRequest,
): Promise<ConversationMoveRequestOutcome> => {
  const key = request.requestKey
  if (key) {
    // Taken before the read it protects: a concurrent retry waits, then finds the receipt.
    await lockKey(tx, `nessie:conversation-move-receipt:${request.actor.userId}:${key}`)
    const repeated = await repeatedOutcome(tx, request, key)
    if (repeated) return repeated
  }
  const moved = await moveConversationUpdates(tx, {
    actor: request.actor, from: request.from, to: request.to, title: request.title, room: request.room,
    newThreadId: request.to === 'new' && key ? keyedUuid(`nessie:conversation-move:${request.actor.userId}:${key}`)
      : undefined,
  })
  if (moved.kind === 'refused') return moved
  const referenceCards = await writeReferenceCards(tx, {
    agentId: moved.agentId, channelId: moved.channelId, threadId: moved.threadId,
    fromThreadIds: moved.moved.map((source) => source.fromThreadId),
  })
  const outcome = requestOutcome(moved, referenceCards)
  if (key) {
    await writeMoveReceipt(tx, {
      userId: request.actor.userId, key, inputHash: moveInputHash(request), channelId: outcome.channelId,
      agentId: outcome.agentId, threadId: outcome.threadId, created: outcome.created,
      moved: outcome.moved.map(({ id, kind, fromThreadId }) => ({ id, kind, fromThreadId })),
      keptBehind: outcome.keptBehind.map(({ id, kind, threadId, reason }) => ({ id, kind, threadId, reason })),
    })
  }
  return outcome
}

/** The request, carried out in one transaction and audited after it; a refusal and a repeat wrote nothing to audit. */
export const requestConversationMove = async (
  prisma: PrismaClient,
  request: ConversationMoveRequest,
): Promise<ConversationMoveRequestOutcome> => {
  const outcome = await prisma.$transaction((tx) => writeRequestedMove(tx, request))
  if (outcome.kind === 'moved' && !outcome.repeated) await auditMove(prisma, request, outcome)
  return outcome
}

/**
 * Tell the room's open screens after commit: each conversation the move
 * touched changed what reports into it, so its header and the agent's lists
 * refetch (`conversation.updated`, content-free), and the destination's feed
 * gets its reference cards (`message.new`), on the room's channel scope only:
 * an agent DM has one reader. Run for a repeat too: it is idempotent and
 * carries nothing, so a crash between a move's commit and its announcement
 * leaves no screen stale once the request is made again. Best effort, like
 * every announcement: the rows are the record and a dropped event costs a
 * refresh.
 */
export const announceConversationMove = async (
  realtime: MessageEnvelopePublisher,
  outcome: Moved,
): Promise<void> => {
  const touched = new Set([outcome.threadId, ...outcome.moved.map((source) => source.fromThreadId)])
  for (const threadId of touched) {
    await publishConversationUpdated(realtime, { agentId: outcome.agentId, channelId: outcome.channelId, threadId })
  }
  for (const card of outcome.referenceCards) {
    await publishMessageEnvelope(realtime, [{ kind: 'channel', channelId: parseChannelId(outcome.channelId) }], {
      channelId: outcome.channelId,
      message: { agentId: outcome.agentId, content: card.content, id: card.messageId, role: 'assistant' },
      silent: true,
      threadId: outcome.threadId,
    })
  }
}

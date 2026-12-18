import { Prisma } from '@prisma/client'

import { openRoomConversation, type AgentDirectRoom } from './agent-direct-room.js'
import {
  loadRoomSourceIds, loadRoomSources, loadViewerDirectRoom, type ConversationSource, type ConversationSourceViewer,
  type RoomSource, type RoomSourceFilter,
} from './agent-conversation-sources.js'
import { ordinaryConversationRefusal, type OrdinaryConversationRefusal } from './agent-ordinary-conversation.js'
import { conversationSourceTriggerWhere } from './agent-source-trigger.js'
import { assertTransactionClient } from './agent-source-transaction.js'

/**
 * "Move this to another conversation"
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3), as one
 * write: `report_thread_id` on the triggers and `thread_id` on the bindings
 * that report into the old conversation. It takes effect with the next
 * occurrence; whatever had already started or been queued finishes where it
 * was queued (`run_thread_id`). Nothing is re-approved, cancelled or replayed,
 * and the launch revision does not move.
 */

/** Only the DM's own person, live: the caller has already proved the session or run is theirs. */
export type MoveConversationActor = ConversationSourceViewer

/**
 * Why a move did not happen.
 *
 * - `not_found`: the conversation moved from, or a named source, is not in an
 *   agent DM whose person the actor is, or not in the room the caller is bound
 *   to (`room`). Another person's and a missing one read the same, and
 *   `sourceId` is the first named id the actor's room does not hold, whatever
 *   the reason.
 * - `nothing_to_move`, `skip_when_empty` (a `skipWhenEmpty` schedule reads
 *   its own thread), `same_conversation` (everything named reports there
 *   already).
 * - The destination's: `ordinaryConversationRefusal`. A thread outside the
 *   actor's room is `destination_not_found`, like a missing one.
 */
export type MoveRefusalReason =
  | 'not_found'
  | 'nothing_to_move'
  | 'skip_when_empty'
  | 'same_conversation'
  | OrdinaryConversationRefusal

/** A source that moved, with the conversation it reported into before. */
export type MovedConversationSource = ConversationSource & { fromThreadId: string }

export type MoveConversationUpdatesOutcome =
  | {
    kind: 'moved'
    /** The agent DM it all happened in. */
    channelId: string
    agentId: string
    /** The conversation the sources now report into. */
    threadId: string
    /** Whether `to: 'new'` opened it. */
    created: boolean
    moved: MovedConversationSource[]
    /** Left where they were, each with why. */
    keptBehind: Array<ConversationSource & { reason: 'skip_when_empty' | 'already_there' }>
  }
  | { kind: 'refused'; reason: MoveRefusalReason; sourceId?: string }

type Tx = Prisma.TransactionClient
type Refused = Extract<MoveConversationUpdatesOutcome, { kind: 'refused' }>
const refused = (reason: MoveRefusalReason, sourceId?: string): Refused =>
  ({ kind: 'refused', reason, ...(sourceId ? { sourceId } : {}) })

/** A room the actor is a member of, so a lookup never reaches another person's DM. */
const actorRoomWhere = (actor: MoveConversationActor): Prisma.ChannelWhereInput => ({
  organizationId: actor.organizationId, members: { some: { userId: actor.userId } },
})

/**
 * The actor's own room the move is about: the old conversation's, or the room
 * of the first named source found among the actor's own rooms.
 */
const actorRoom = async (
  tx: Tx,
  actor: MoveConversationActor,
  from: { threadId: string } | { sourceIds: string[] },
): Promise<AgentDirectRoom | null> => {
  let channelId: string | undefined
  if ('threadId' in from) {
    channelId = (await tx.thread.findFirst({ where: { id: from.threadId, channel: actorRoomWhere(actor) },
      select: { channelId: true } }))?.channelId
  } else {
    const [triggers, bindings] = await Promise.all([
      tx.agentTrigger.findMany({ where: { id: { in: from.sourceIds }, targetChannel: actorRoomWhere(actor) },
        select: { id: true, targetChannelId: true } }),
      tx.agentConversationBinding.findMany({ where: { id: { in: from.sourceIds }, channel: actorRoomWhere(actor) },
        select: { id: true, channelId: true } }),
    ])
    const roomOf = new Map<string, string>([
      ...triggers.flatMap((row) => row.targetChannelId ? [[row.id, row.targetChannelId] as const] : []),
      ...bindings.map((row) => [row.id, row.channelId] as const),
    ])
    channelId = from.sourceIds.map((id) => roomOf.get(id)).find((room) => room !== undefined)
  }
  return channelId ? await loadViewerDirectRoom(tx, channelId, actor) : null
}

/**
 * Lock the rows that can qualify, then read only those: what is moved is
 * what was checked, and a concurrent edit of a destination waits. The agent's
 * row comes first, as `deleteAgent` takes it before the agent's triggers: the
 * conversation a move opens names the agent, so it would ask for that row
 * anyway, with the triggers already held.
 */
const lockRoomSources = async (
  tx: Tx,
  room: AgentDirectRoom,
  actor: MoveConversationActor,
  filter: RoomSourceFilter,
): Promise<RoomSource[]> => {
  await tx.$queryRaw`SELECT id FROM agents WHERE id = ${room.agentId}::uuid FOR KEY SHARE`
  // Ids only: names are drawn once, under the locks.
  const { triggerIds, bindingIds } = await loadRoomSourceIds(tx, room, filter)
  if (triggerIds.length > 0) {
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ANY(${triggerIds}::uuid[]) ORDER BY id
      FOR NO KEY UPDATE`
  }
  if (bindingIds.length > 0) {
    await tx.$queryRaw`SELECT id FROM agent_conversation_bindings WHERE id = ANY(${bindingIds}::uuid[]) ORDER BY id
      FOR UPDATE`
  }
  // Re-read under the locks; a row that stopped qualifying meanwhile drops out.
  return triggerIds.length + bindingIds.length === 0 ? [] : await loadRoomSources(tx, room, actor, {
    ...filter, ids: [...triggerIds, ...bindingIds],
  })
}

/**
 * Rebind what reports into a conversation of the actor's own agent DM.
 *
 * - `from: { threadId }` moves everything that reports there, whoever set it
 *   up, including a pending one-off and a manual trigger; `from: { sourceIds }`
 *   moves exactly those (`listConversationSources` ids), from any conversation
 *   of one DM.
 * - `to: 'new'` opens a conversation (titled `title` when given) in the
 *   person's name; `to: { threadId }` names an ordinary one in the same DM
 *   (`ordinaryConversationRefusal`).
 * - A source the actor may not read moves too and comes back named by kind.
 * - A `skipWhenEmpty` schedule never moves: named, the move is refused; swept
 *   up with the rest, it stays and is listed in `keptBehind`. So does a named
 *   source that already reports to the destination; when every one does, the
 *   move is refused as `same_conversation`.
 *
 * Must run inside a transaction.
 */
export const moveConversationUpdates = async (
  tx: Tx,
  input: {
    actor: MoveConversationActor
    from: { threadId: string } | { sourceIds: string[] }
    to: 'new' | { threadId: string }
    title?: string | undefined
    /** The id `to: 'new'` opens its conversation with, when the request names one. */
    newThreadId?: string | undefined
    /**
     * The one agent DM the move must stay in (a run's own room). Checked as
     * soon as the actor's room is known, before any other verdict, so another
     * room's conversation or source reads as not found and nothing else.
     */
    room?: { channelId: string; agentId: string } | undefined
  },
): Promise<MoveConversationUpdatesOutcome> => {
  assertTransactionClient(tx)
  const named = 'sourceIds' in input.from ? [...new Set(input.from.sourceIds)] : null
  if (named?.length === 0) return refused('nothing_to_move')

  const room = await actorRoom(tx, input.actor, named ? { sourceIds: named } : input.from)
  if (!room) return refused('not_found', named?.[0])
  if (input.room && (input.room.channelId !== room.channelId || input.room.agentId !== room.agentId)) {
    return refused('not_found', named?.[0])
  }
  if (input.to !== 'new' && 'threadId' in input.from && input.to.threadId === input.from.threadId) {
    return refused('same_conversation')
  }

  const selected = await lockRoomSources(tx, room, input.actor,
    named ? { ids: named } : { threadId: 'threadId' in input.from ? input.from.threadId : undefined })
  const missing = named?.find((id) => !selected.some((source) => source.id === id))
  if (missing) return refused('not_found', missing)
  const skipping = selected.filter((source) => source.skipsWhenEmpty)
  const movable = selected.filter((source) => !source.skipsWhenEmpty)
  if (named && skipping[0]) return refused('skip_when_empty', skipping[0].id)
  if (movable.length === 0) return skipping[0] ? refused('skip_when_empty', skipping[0].id) : refused('nothing_to_move')

  let destination: { threadId: string; created: boolean }
  if (input.to === 'new') {
    destination = { ...await openRoomConversation(tx, room, input.title, input.newThreadId), created: true }
  } else {
    const reason = await ordinaryConversationRefusal(tx, room, input.to.threadId)
    if (reason) return refused(reason)
    destination = { threadId: input.to.threadId, created: false }
  }
  const alreadyThere = movable.filter((source) => source.threadId === destination.threadId)
  const moving = movable.filter((source) => source.threadId !== destination.threadId)
  if (moving.length === 0) return refused('same_conversation')

  await writeMove(tx, moving, destination.threadId)
  // The project id goes with its name: a caller that shows the name records the project as read.
  const publicSource = ({ id, kind, name, projectId }: ConversationSource) => ({ id, kind, name, projectId })
  return {
    kind: 'moved',
    channelId: room.channelId,
    agentId: room.agentId,
    ...destination,
    moved: moving.map((source) => ({ ...publicSource(source), threadId: destination.threadId,
      fromThreadId: source.threadId })),
    keptBehind: [
      ...skipping.map((source) => ({ ...publicSource(source), threadId: source.threadId,
        reason: 'skip_when_empty' as const })),
      ...alreadyThere.map((source) => ({ ...publicSource(source), threadId: source.threadId,
        reason: 'already_there' as const })),
    ],
  }
}

/** The one write. Every locked row must still qualify: a short count is a broken invariant, not an answer. */
const writeMove = async (tx: Tx, moving: readonly RoomSource[], threadId: string): Promise<void> => {
  const triggerIds = moving.filter((source) => source.origin === 'trigger').map((source) => source.id)
  const bindingIds = moving.filter((source) => source.origin === 'binding').map((source) => source.id)
  const [triggers, bindings] = await Promise.all([
    triggerIds.length === 0 ? { count: 0 } : tx.agentTrigger.updateMany({
      where: { id: { in: triggerIds }, AND: [conversationSourceTriggerWhere()] },
      data: { reportThreadId: threadId },
    }),
    bindingIds.length === 0 ? { count: 0 } : tx.agentConversationBinding.updateMany({
      where: { id: { in: bindingIds } }, data: { threadId },
    }),
  ])
  if (triggers.count !== triggerIds.length || bindings.count !== bindingIds.length) {
    throw new Error(`Moved ${triggers.count + bindings.count} of ${moving.length} locked sources.`)
  }
}

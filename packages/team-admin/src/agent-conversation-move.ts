import { Prisma } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'

import { openRoomConversation, type AgentDirectRoom } from './agent-direct-room.js'
import {
  loadRoomSources, loadViewerDirectRoom, type ConversationSource, type ConversationSourceViewer,
} from './agent-conversation-sources.js'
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
 * Why a move did not happen. `not_found` covers every room the actor is not
 * the person of, in their team or another, so a refusal never confirms a room.
 * The destination reasons are the design's list: never General, a workspace,
 * an SMS or booking thread, another room (an email thread is always in its
 * mailbox's room), or a conversation with another agent.
 */
export type MoveRefusalReason =
  | 'not_found'
  | 'nothing_to_move'
  | 'skip_when_empty'
  | 'same_conversation'
  | 'destination_not_found'
  | 'general'
  | 'workspace'
  | 'sms'
  | 'booking'
  | 'other_room'
  | 'other_agent'

export type MoveConversationUpdatesOutcome =
  | {
    kind: 'moved'
    /** The conversation the sources now report into. */
    threadId: string
    /** Whether `to: 'new'` opened it. */
    created: boolean
    moved: ConversationSource[]
    /** Left where they were, each with why: a `skipWhenEmpty` schedule reads its own thread. */
    keptBehind: Array<ConversationSource & { reason: 'skip_when_empty' }>
  }
  | { kind: 'refused'; reason: MoveRefusalReason; sourceId?: string }

type Tx = Prisma.TransactionClient
type Refused = Extract<MoveConversationUpdatesOutcome, { kind: 'refused' }>
const refused = (reason: MoveRefusalReason, sourceId?: string): Refused =>
  ({ kind: 'refused', reason, ...(sourceId ? { sourceId } : {}) })

/** The one room the move is about, from the old conversation or from the named sources. */
const fromChannelId = async (
  tx: Tx,
  from: { threadId: string } | { sourceIds: string[] },
): Promise<string | null> => {
  if ('threadId' in from) {
    return (await tx.thread.findUnique({ where: { id: from.threadId }, select: { channelId: true } }))?.channelId
      ?? null
  }
  const [triggers, bindings] = await Promise.all([
    tx.agentTrigger.findMany({ where: { id: { in: from.sourceIds } }, select: { targetChannelId: true } }),
    tx.agentConversationBinding.findMany({ where: { id: { in: from.sourceIds } }, select: { channelId: true } }),
  ])
  // Any one source names the room; a source of another room is then missing
  // from that room's list, and the move is refused as not found.
  return triggers.find((row) => row.targetChannelId)?.targetChannelId ?? bindings[0]?.channelId ?? null
}

const SMS_MARKERS = ['personalSmsKey', 'personalSmsInboxKey'] as const
const BOOKING_MARKER = 'personalGuestBookingRequestId'

/** An ordinary conversation of this DM with this agent, or why it is not one. */
const checkDestination = async (
  tx: Tx,
  room: AgentDirectRoom,
  threadId: string,
): Promise<MoveRefusalReason | null> => {
  const [thread] = await tx.$queryRaw<Array<{
    agent_id: string | null; channel_id: string; metadata: unknown; work_kind: string | null
  }>>`SELECT agent_id, channel_id, metadata, work_kind FROM threads WHERE id = ${threadId}::uuid`
  if (!thread) return 'destination_not_found'
  // Outside this DM first: nothing about another room's thread is said.
  if (thread.channel_id !== room.channelId) return 'other_room'
  if (thread.agent_id === null) return 'general'
  if (thread.work_kind !== null) return 'workspace'
  const metadata = isJsonRecord(thread.metadata) ? thread.metadata : {}
  if (SMS_MARKERS.some((key) => Object.hasOwn(metadata, key))) return 'sms'
  if (Object.hasOwn(metadata, BOOKING_MARKER)) return 'booking'
  if (thread.agent_id !== room.agentId) return 'other_agent'
  return null
}

/**
 * Rebind what reports into a conversation of the actor's own agent DM.
 *
 * - `from: { threadId }` moves everything that reports there, whoever set it
 *   up, including a pending one-off; `from: { sourceIds }` moves exactly those
 *   (`listConversationSources` ids), from any conversation of one DM.
 * - `to: 'new'` opens a conversation (titled `title` when given) in the
 *   person's name; `to: { threadId }` names an ordinary one in the same DM.
 * - A source the actor may not read moves too and comes back named by kind.
 * - A `skipWhenEmpty` schedule never moves: named, the move is refused; swept
 *   up with the rest, it stays and is listed in `keptBehind`.
 *
 * Must run inside a transaction: the room's trigger and binding rows are
 * locked before they are read, so a concurrent edit of a destination waits.
 */
export const moveConversationUpdates = async (
  tx: Tx,
  input: {
    actor: MoveConversationActor
    from: { threadId: string } | { sourceIds: string[] }
    to: 'new' | { threadId: string }
    title?: string | undefined
  },
): Promise<MoveConversationUpdatesOutcome> => {
  assertTransactionClient(tx)
  const named = 'sourceIds' in input.from ? [...new Set(input.from.sourceIds)] : null
  if (named?.length === 0) return refused('nothing_to_move')

  const channelId = await fromChannelId(tx, input.from)
  const room = channelId ? await loadViewerDirectRoom(tx, channelId, input.actor) : null
  if (!room) return refused('not_found')
  if (input.to !== 'new' && 'threadId' in input.from && input.to.threadId === input.from.threadId) {
    return refused('same_conversation')
  }

  // Locked in one order (id) before the read, so what is moved is what was checked.
  await tx.$queryRaw`SELECT id FROM agent_triggers WHERE agent_id = ${room.agentId}::uuid
    AND target_channel_id = ${room.channelId}::uuid ORDER BY id FOR NO KEY UPDATE`
  await tx.$queryRaw`SELECT id FROM agent_conversation_bindings WHERE channel_id = ${room.channelId}::uuid
    AND agent_id = ${room.agentId}::uuid ORDER BY id FOR UPDATE`

  const fromThreadId = 'threadId' in input.from ? input.from.threadId : undefined
  const sources = await loadRoomSources(tx, room, input.actor, fromThreadId)
  const selected = named ? sources.filter((source) => named.includes(source.id)) : sources
  if (named && selected.length !== named.length) {
    return refused('not_found', named.find((id) => !sources.some((source) => source.id === id)))
  }
  const skipping = selected.filter((source) => source.skipsWhenEmpty)
  const moving = selected.filter((source) => !source.skipsWhenEmpty)
  if (named && skipping[0]) return refused('skip_when_empty', skipping[0].id)
  if (moving.length === 0) return skipping[0] ? refused('skip_when_empty', skipping[0].id) : refused('nothing_to_move')

  let destination: { threadId: string; created: boolean }
  if (input.to === 'new') {
    destination = { ...await openRoomConversation(tx, room, input.title), created: true }
  } else {
    const reason = await checkDestination(tx, room, input.to.threadId)
    if (reason) return refused(reason)
    destination = { threadId: input.to.threadId, created: false }
  }

  const triggerIds = moving.filter((source) => source.origin === 'trigger').map((source) => source.id)
  const bindingIds = moving.filter((source) => source.origin === 'binding').map((source) => source.id)
  if (triggerIds.length > 0) {
    await tx.agentTrigger.updateMany({ where: { id: { in: triggerIds } },
      data: { reportThreadId: destination.threadId } })
  }
  if (bindingIds.length > 0) {
    await tx.agentConversationBinding.updateMany({ where: { id: { in: bindingIds } },
      data: { threadId: destination.threadId } })
  }
  const publicSource = ({ id, kind, name }: ConversationSource): ConversationSource =>
    ({ id, kind, name, threadId: destination.threadId })
  return {
    kind: 'moved',
    ...destination,
    moved: moving.map(publicSource),
    keptBehind: skipping.map(({ id, kind, name, threadId }) => ({ id, kind, name, threadId, reason: 'skip_when_empty' })),
  }
}

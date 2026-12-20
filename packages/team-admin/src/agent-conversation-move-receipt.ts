import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { stableStringify } from '@nessie/db'
import { ConversationSourceListKindSchema } from '@nessie/schemas'
import { z } from 'zod'

import {
  loadRoomSources, loadViewerDirectRoom, type ConversationSourceKind, type ConversationSourceViewer,
} from './agent-conversation-sources.js'
import type { AgentDirectRoom } from './agent-direct-room.js'

/**
 * The receipt of a keyed move (`agent_conversation_move_receipts`,
 * docs/plans/2026-12-17-agent-conversation-organisation.md → Doors): what the
 * first attempt moved and kept behind, from where and to where. A repeat with
 * the same input answers from it and writes nothing, whichever destination
 * form it named; the same key with other input is refused.
 */

type Tx = Prisma.TransactionClient

const KIND = ConversationSourceListKindSchema
const ReceiptMovedSchema = z.array(z.object({ id: z.string(), kind: KIND, fromThreadId: z.string() }))
const ReceiptKeptSchema = z.array(z.object({
  id: z.string(), kind: KIND, threadId: z.string(), reason: z.enum(['skip_when_empty', 'already_there']),
}))

export type ReceiptMoved = z.infer<typeof ReceiptMovedSchema>[number]
export type ReceiptKept = z.infer<typeof ReceiptKeptSchema>[number]

/** What a request asked for, as its receipt compares it: the order of named sources does not matter. */
export const moveInputHash = (input: {
  from: { threadId: string } | { sourceIds: readonly string[] }
  to: 'new' | { threadId: string }
  title?: string | undefined
}): string => createHash('sha256').update(stableStringify({
  from: 'threadId' in input.from
    ? { threadId: input.from.threadId }
    : { sourceIds: [...new Set(input.from.sourceIds)].sort() },
  to: input.to === 'new' ? 'new' : { threadId: input.to.threadId },
  title: input.title?.trim() || null,
})).digest('hex')

export type MoveReceipt = {
  inputHash: string
  channelId: string
  agentId: string
  /** Null once the destination was deleted. */
  threadId: string | null
  created: boolean
  moved: ReceiptMoved[]
  keptBehind: ReceiptKept[]
}

export const readMoveReceipt = async (tx: Tx, userId: string, key: string): Promise<MoveReceipt | null> => {
  const row = await tx.agentConversationMoveReceipt.findUnique({
    where: { userId_key: { userId, key } },
    select: { inputHash: true, channelId: true, agentId: true, threadId: true, created: true, moved: true,
      keptBehind: true },
  })
  return row
    ? { ...row, moved: ReceiptMovedSchema.parse(row.moved), keptBehind: ReceiptKeptSchema.parse(row.keptBehind) }
    : null
}

export const writeMoveReceipt = async (
  tx: Tx,
  input: { userId: string; key: string } & Omit<MoveReceipt, 'threadId'> & { threadId: string },
): Promise<void> => {
  await tx.agentConversationMoveReceipt.create({ data: {
    userId: input.userId, key: input.key, inputHash: input.inputHash, channelId: input.channelId,
    agentId: input.agentId, threadId: input.threadId, created: input.created,
    moved: ReceiptMovedSchema.parse(input.moved), keptBehind: ReceiptKeptSchema.parse(input.keptBehind),
  } })
}

/** One source as a repeat names it: under the reader's access now, or by its kind when it is gone. */
export type RepeatedSource = { id: string; kind: ConversationSourceKind; name: string | null; projectId: string | null }

export type ReceiptRoomVerdict =
  | { kind: 'room'; room: AgentDirectRoom; threadId: string }
  | { kind: 'refused'; reason: 'not_found' | 'destination_not_found' }

/**
 * Whether the receipt's room is still this reader's, inside the room the
 * caller is bound to, and its destination still there. Another person's, a
 * lapsed room and another room read as not found, as everywhere else.
 */
export const receiptRoom = async (
  tx: Tx,
  receipt: MoveReceipt,
  viewer: ConversationSourceViewer,
  bound: { channelId: string; agentId: string } | undefined,
): Promise<ReceiptRoomVerdict> => {
  const room = await loadViewerDirectRoom(tx, receipt.channelId, viewer)
  if (!room || room.agentId !== receipt.agentId
    || (bound && (bound.channelId !== room.channelId || bound.agentId !== room.agentId))) {
    return { kind: 'refused', reason: 'not_found' }
  }
  return receipt.threadId ? { kind: 'room', room, threadId: receipt.threadId }
    : { kind: 'refused', reason: 'destination_not_found' }
}

/** Every source a receipt names, by id, as the reader may see it now. */
export const nameReceiptSources = async (
  tx: Tx,
  room: AgentDirectRoom,
  viewer: ConversationSourceViewer,
  receipt: MoveReceipt,
): Promise<Map<string, RepeatedSource>> => {
  const ids = [...receipt.moved, ...receipt.keptBehind].map((source) => source.id)
  const current = ids.length === 0 ? [] : await loadRoomSources(tx, room, viewer, { ids })
  const named = new Map(current.map(({ id, kind, name, projectId }) => [id, { id, kind, name, projectId }]))
  for (const source of [...receipt.moved, ...receipt.keptBehind]) {
    if (!named.has(source.id)) named.set(source.id, { id: source.id, kind: source.kind, name: null, projectId: null })
  }
  return named
}

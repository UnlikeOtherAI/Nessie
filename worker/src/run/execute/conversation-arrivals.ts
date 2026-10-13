import type { PrismaClient } from '@prisma/client'
import type { ProviderMessage } from '@nessie/runtime'
import { companyMessageHistoryWhere, resolveThreadHistoryPolicy } from '@nessie/runtime'
import { readPostedByRunId } from '@nessie/schemas'

import { redactMessageContent } from '../message-redaction.js'
import { arrivedAfter, watermarkAfter, type ConversationWatermark } from './conversation-watermark.js'
import { toProviderConversationMessage } from './prompt.js'
import {
  admitConversationTurns,
  CONVERSATION_TURN_SELECT,
  roomConversationWhere,
  type ConversationAdmission,
  type ConversationScope,
  type ConversationTurnRow,
} from './prompt-conversation.js'

/**
 * While a run works, its conversation keeps arriving
 * (docs/standards/tech-and-run-budgets.md → "A message reaches a working run").
 *
 * At every boundary where a run can take a steer it also reads every message
 * that arrived in its container thread since it last read — any thread, any
 * sender — and appends them to the transcript it is already working from, in
 * arrival order, each opening with its thread token. Nothing restarts and the
 * window the run opened with is not rebuilt: the context is extended, never
 * replaced. Each message is admitted exactly as the window admits a turn
 * (`admitConversationTurns`), so a turn its reader may not read is the
 * placeholder, and what it read joins the run's sink — as assembled context,
 * never as a read the asker chose.
 *
 * Reading is not answering. These turns enter as `conversation_update`, which
 * the completion review never takes for the person's newest request; a
 * message waiting for this agent still drains into a run of its own when this
 * one ends. The run's own steers are taken apart from these (`run-steering.ts`).
 */

/** What a run reads its conversation with: the window's admission and scope, and whose posts are its own. */
export type ConversationReader = ConversationAdmission & ConversationScope & {
  agentId: string
  runId: string
}

/** One message that arrived, as the run reads it. */
export type ConversationArrival = {
  at: Date
  messageId: string
  /** The words as written, for the thought log; null for a withheld turn, which the run did not read. */
  readText: string | null
  turn: ProviderMessage
}

/**
 * The run's own posts carry its stamp, including user-role posts made as its
 * delegating person. Sender identity alone cannot identify which run wrote it.
 */
const isOwnPost = (reader: ConversationReader, row: ConversationTurnRow): boolean =>
  readPostedByRunId(row.metadata) === reader.runId

/**
 * Every message after the mark, oldest first, less the run's own posts; and
 * the mark past all of them. One indexed read of the container thread.
 */
export const readArrivedRows = async (
  prisma: PrismaClient,
  reader: ConversationReader,
  watermark: ConversationWatermark | null,
): Promise<{ rows: ConversationTurnRow[]; watermark: ConversationWatermark | null }> => {
  const history = await resolveThreadHistoryPolicy(prisma, reader.threadId)
  const rows = await prisma.message.findMany({
    where: { ...roomConversationWhere(reader), AND: [
      ...(roomConversationWhere(reader).AND ?? []), companyMessageHistoryWhere(history), arrivedAfter(watermark),
    ] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: CONVERSATION_TURN_SELECT,
  })
  return { rows: rows.filter((row) => !isOwnPost(reader, row)), watermark: watermarkAfter(watermark, rows) }
}

/** The arrived messages as the run reads them: admitted, labelled, redacted, in order. */
export const admitArrivals = async (
  prisma: PrismaClient,
  reader: ConversationReader,
  rows: readonly ConversationTurnRow[],
): Promise<ConversationArrival[]> => {
  if (rows.length === 0) return []
  const turns = await admitConversationTurns(prisma, {
    ...reader, consumedSources: reader.consumedSources.assembled(),
  }, rows)
  return rows.map((row, index) => {
    const turn = turns[index]!
    return {
      at: row.createdAt,
      messageId: row.id,
      readText: turn.id === undefined ? null : row.content,
      turn: redactMessageContent(toProviderConversationMessage(turn, reader.agentId, 'conversation_update')),
    }
  })
}

import type { Prisma, PrismaClient } from '@prisma/client'

import { placeTriggerConversation } from './agent-source-conversation.js'
import { standingTriggerWhere } from './agent-source-trigger.js'

const BATCH = 100

/** A thread is its room's General: the first thread no agent started (`ensureDefaultThread`). */
const isGeneralThread = async (tx: Prisma.TransactionClient, threadId: string, channelId: string): Promise<boolean> => {
  const general = await tx.thread.findFirst({
    where: { channelId, OR: [{ agentId: null }, { channel: { dashboardId: { not: null } } }] },
    orderBy: { createdAt: 'asc' }, select: { id: true },
  })
  return general?.id === threadId
}

/**
 * Existing triggers get the conversation a new one would
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Data, "Existing
 * triggers"): each live standing trigger in an agent DM whose target is the
 * DM's General thread and whose route is still null. A trigger that reports
 * into somebody's chat stays there until the person moves it, because its
 * instructions may lean on what was said there.
 *
 * Only `report_thread_id` is written: no message, no approval, no launch
 * revision. Idempotent: a second run finds nothing to do. Bounded batches in
 * id order, one transaction per trigger, so a row outside an agent DM is
 * passed over once rather than read again forever.
 */
export const reconcileTriggerConversations = async (
  prisma: PrismaClient,
): Promise<{ examined: number; opened: number }> => {
  let examined = 0
  let opened = 0
  let after: string | undefined
  for (;;) {
    const batch = await prisma.agentTrigger.findMany({
      where: { AND: [standingTriggerWhere(), { reportThreadId: null, targetChannelId: { not: null },
        targetThreadId: { not: null }, targetThread: { agentId: null } }],
      ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' }, take: BATCH, select: { id: true },
    })
    if (!batch.length) break
    for (const { id } of batch) {
      examined += 1
      const placed = await prisma.$transaction(async (tx) => {
        // Read again under the row lock: an edit or a move since the scan wins.
        const [row] = await tx.$queryRaw<Array<{ target_channel_id: string | null; target_thread_id: string | null;
          report_thread_id: string | null }>>`SELECT target_channel_id, target_thread_id, report_thread_id
          FROM agent_triggers WHERE id = ${id}::uuid FOR NO KEY UPDATE`
        if (!row || row.report_thread_id || !row.target_channel_id || !row.target_thread_id) return false
        if (!await isGeneralThread(tx, row.target_thread_id, row.target_channel_id)) return false
        return (await placeTriggerConversation(tx, { triggerId: id, conversation: 'own' })).created
      })
      if (placed) opened += 1
    }
    after = batch[batch.length - 1]!.id
    if (batch.length < BATCH) break
  }
  return { examined, opened }
}

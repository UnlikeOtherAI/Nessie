import { Prisma, type PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { lockTicketWorkCard } from '@nessie/team-admin/ticket-work-conversation'
import { publishReactionChanged, setAgentReaction, WORKING_EMOJI } from './working-marker.js'

/** A ticket kickoff is hidden. Reflect its live run on the visible card too.
 * Read current state under the card lock: late pickup, overlapping runs and
 * a retried cleanup must all converge on the same reaction. */
export const syncTicketWorking = async (
  prisma: PrismaClient, transport: PgRealtimeTransport | null, workId: string,
): Promise<void> => {
  try {
    const change = await prisma.$transaction(async tx => {
      await lockTicketWorkCard(tx, workId)
      const work = await tx.agentTicketWork.findUnique({ where: { id: workId },
        select: { agentId: true, taskId: true, projectId: true } })
      if (!work) return
      const [card] = await tx.$queryRaw<Array<{ id: string; threadId: string }>>(Prisma.sql`
        SELECT m.id, m.thread_id AS "threadId" FROM messages m
        JOIN threads t ON t.id = m.thread_id
        JOIN channels c ON c.id = t.channel_id
        WHERE m.role = 'assistant' AND m.root_message_id IS NULL AND m.deleted_at IS NULL
          AND m.metadata ? 'ticketWorkStarted'
          AND m.metadata #>> '{ticketWorkStarted,taskId}' = ${work.taskId}
          AND m.metadata #>> '{ticketWorkStarted,workId}' = ${workId}
          AND m.agent_id = ${work.agentId}::uuid AND c.archived_at IS NULL AND c.deleted_at IS NULL
          AND (m.id = ${workId}::uuid OR EXISTS (
            SELECT 1 FROM agent_conversation_bindings b WHERE b.thread_id = m.thread_id
              AND b.agent_id = m.agent_id AND b.project_id = ${work.projectId}::uuid AND b.kind = 'project'))
        ORDER BY m.created_at DESC, m.id DESC LIMIT 1 FOR UPDATE OF m`)
      if (!card) return
      const active = await tx.run.findFirst({ where: { ticketWorkId: workId, agentId: work.agentId, status: 'running' },
        select: { id: true } })
      const input = { messageId: card.id, agentId: work.agentId, emoji: WORKING_EMOJI }
      const previous = await tx.messageReaction.findFirst({ where: { ...input, onBehalfOfUserId: null } })
      if (active && !previous) {
        return { thread: card.threadId, row: await setAgentReaction(tx, input), operation: 'upsert' as const }
      }
      if (!active && previous) {
        await tx.messageReaction.delete({ where: { id: previous.id } })
        return { thread: card.threadId, row: previous, operation: 'remove' as const }
      }
    })
    if (transport && change) await publishReactionChanged(transport, change.thread, change.row, change.operation)
  } catch (error) {
    console.warn('[worker] could not sync ticket working reaction', error)
  }
}

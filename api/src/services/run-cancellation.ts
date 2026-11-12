import type { PrismaClient } from '@prisma/client'
import { drainPendingThreadMessagesBestEffort } from '@nessie/db'
import { expirePendingToolApprovalsForRunInTransaction } from './approval-resume.js'
import { cancelAgentCardsForRun } from './agent-card-sweep.js'
import type { ClosedAgentCard } from './agent-card-closed-announce.js'

/** Terminal state and every durable effect commit together, including on repair. */
export const settleImmediateRunCancellation = async (
  prisma: PrismaClient, runId: string, cancelledByUserId: string,
): Promise<{ closedCards: ClosedAgentCard[] } | null> => {
  const result = await prisma.$transaction(async tx => {
    // Serialize retries with the terminal transition. A failed cleanup leaves
    // the run live; an older partially cancelled run is repaired under this lock.
    await tx.$queryRaw`SELECT id FROM runs WHERE id = ${runId}::uuid FOR UPDATE`
    const run = await tx.run.findUnique({ where: { id: runId }, select: {
      status: true, cancelRequestedAt: true, cancelRequestedByUserId: true,
      agentId: true, principalUserId: true, threadId: true,
    } })
    if (!run || !['pending', 'waiting_approval', 'waiting_input', 'cancelled'].includes(run.status)) return null
    const now = new Date()
    const requestedAt = run.cancelRequestedAt ?? now
    const requestedBy = run.cancelRequestedByUserId ?? cancelledByUserId
    if (run.status !== 'cancelled') {
      await tx.run.update({ where: { id: runId }, data: {
        status: 'cancelled', finishedAt: now, cancelRequestedAt: requestedAt, cancelRequestedByUserId: requestedBy,
      } })
    }
    await expirePendingToolApprovalsForRunInTransaction(tx, runId)
    const closedCards = await cancelAgentCardsForRun(tx, runId)
    await tx.task.updateMany({ where: { runId }, data: { status: 'cancelled' } })
    const task = await tx.task.findFirst({ where: { runId }, select: { id: true } })
    if (task && !await tx.taskEvent.findFirst({ where: { taskId: task.id, eventType: 'run.cancelled' },
      select: { id: true } })) {
      await tx.taskEvent.create({ data: {
        taskId: task.id, eventType: 'run.cancelled', payload: {
          cancelRequestedAt: requestedAt.toISOString(), cancelledByUserId: requestedBy,
          hadPartialText: false, stage: 'queued',
        },
      } })
    }
    return { closedCards, run }
  })
  if (!result) return null
  await drainPendingThreadMessagesBestEffort(prisma, {
    agentId: result.run.agentId, threadId: result.run.threadId,
    ...(result.run.principalUserId ? { principalUserId: result.run.principalUserId } : {}),
  })
  return { closedCards: result.closedCards }
}

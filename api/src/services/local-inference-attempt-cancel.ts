import type { PrismaClient } from '@prisma/client'
import { notifyLocalInferenceAttempt } from '@nessie/runtime'

/**
 * A run's cancel is already durable when this runs; announcing it ends the
 * run's live local attempts at once: the replica holding the host's socket
 * pushes `control`, and a waiting dispatch stops. Each replica's
 * reconciliation read covers an announcement lost before it was sent.
 */
export const announceLocalInferenceRunCancelled = async (prisma: PrismaClient, runId: string): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const attempts = await tx.localInferenceAttempt.findMany({
      where: { runId, state: { in: ['queued', 'leased', 'accepted'] } }, select: { hostId: true, id: true },
    })
    for (const attempt of attempts) {
      await notifyLocalInferenceAttempt(tx, { attemptId: attempt.id, event: 'cancelled', hostId: attempt.hostId })
    }
  })
}

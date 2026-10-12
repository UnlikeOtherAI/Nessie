import type { PrismaClient } from '@prisma/client'

const RETENTION_MS = 60 * 60_000

/**
 * Bounds encrypted local prompt and receipt storage independently of a
 * host's liveness. Frames are never stored, so the attempt row is all there
 * is to retire. The caller owns the cluster-wide sweep lock.
 */
export const sweepExpiredLocalInferenceTransport = async (
  prisma: PrismaClient,
  now = new Date(),
): Promise<void> => {
  await prisma.localInferenceAttempt.updateMany({
    where: {
      deadlineAt: { lte: now },
      state: { in: ['queued', 'leased', 'accepted'] },
    },
    data: { failureReason: 'deadline_exceeded', state: 'expired', terminalAt: now },
  })
  const cutoff = new Date(now.getTime() - RETENTION_MS)
  const terminal = await prisma.localInferenceAttempt.findMany({
    where: { terminalAt: { lte: cutoff } },
    select: { id: true },
    take: 200,
  })
  if (terminal.length) {
    await prisma.localInferenceAttempt.deleteMany({ where: { id: { in: terminal.map((attempt) => attempt.id) } } })
  }
}

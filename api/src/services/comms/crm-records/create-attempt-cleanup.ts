import type { PrismaClient } from '@prisma/client'

/** Remove expired encrypted pending intent; preserve the immutable receipt and its unresolved outcome. */
export const sweepExpiredCrmCreateChallenges = async (prisma: PrismaClient,
  input: { now?: Date; organizationId?: string } = {}): Promise<void> => {
  await prisma.commsCrmCreateAttempt.updateMany({ where: { pendingToken: { not: null },
    pendingTokenExpiresAt: { lte: input.now ?? new Date() },
    ...(input.organizationId ? { organizationId: input.organizationId } : {}) }, data: { pendingToken: null } })
}

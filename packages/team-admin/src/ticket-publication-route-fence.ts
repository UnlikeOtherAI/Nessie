import type { Prisma, PrismaClient } from '@prisma/client'

/** Explicit ownership/source reconfiguration must not retarget a pending or uncertain publication. */
export const hasUnsettledTicketPublications = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; sourceId?: string; taskIds?: readonly string[] },
): Promise<boolean> => {
  if (!input.sourceId && !input.taskIds?.length) return false
  return (await prisma.ticketCommentPublication.count({ where: {
    organizationId: input.organizationId,
    OR: [
      { state: { in: ['staging', 'staged', 'uploading', 'posting', 'posted'] } },
      // The attempt cannot be repeated. Retain its uncertain evidence/bytes,
      // but after its exact approval lifetime it cannot hold routing hostage.
      { state: 'unknown', expiresAt: { gt: new Date() } },
    ],
    ...(input.sourceId ? { sourceId: input.sourceId } : {}),
    ...(input.taskIds?.length ? { taskId: { in: [...input.taskIds] } } : {}),
  } })) > 0
}

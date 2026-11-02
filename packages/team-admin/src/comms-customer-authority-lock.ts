import { Prisma, type PrismaClient } from '@prisma/client'

/** Serialize scope selection and links so a provider switch cannot race a link. */
export const withCustomerAuthorityLock = <T>(
  prisma: PrismaClient,
  scope: { organizationId: string; teamId: string },
  action: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { timeout: number } = { timeout: 15000 },
): Promise<T> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${`comms-crm:${scope.organizationId}:${scope.teamId}`}::text, 0)
    )
  `)
  return action(tx)
}, options)

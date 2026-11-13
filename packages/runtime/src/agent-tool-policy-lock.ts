import { Prisma } from '@prisma/client'

/** Shared by protected policy mutations and transaction-scoped grant consumption. */
export const acquireAgentToolPolicyLock = async (tx: Prisma.TransactionClient, agentId: string): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`${agentId}:tool_policy`}, 0))
  `)
}

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  ExecutorCapabilityDescriptorSchema,
  ImplementedExecutorOperationKeySchema,
  executorWholeSuiteOperationKeys,
  type ImplementedExecutorOperationKey,
} from '@nessie/schemas'
type ExecutorMutationClient = PrismaClient | Prisma.TransactionClient

/** Read the exact latest reviewed capability revision used by the daemon. */
export const latestActiveCapabilityRevision = async (
  tx: Prisma.TransactionClient,
  executorId: string,
): Promise<{ descriptor: unknown; revision: number } | null> => {
  const latest = await tx.executorCapabilityRevision.findFirst({
    where: { executorId },
    orderBy: { revision: 'desc' },
    select: { descriptor: true, reviewStatus: true, revision: true },
  })
  if (!latest || latest.reviewStatus !== 'active') return null
  return { descriptor: latest.descriptor, revision: latest.revision }
}

/** Resolve the current reviewed suite, excluding unsupported operations. */
export const resolveExecutorWholeSuiteOperationKeys = async (
  tx: Prisma.TransactionClient,
  executorId: string,
): Promise<ImplementedExecutorOperationKey[]> => {
  const active = await latestActiveCapabilityRevision(tx, executorId)
  if (!active) return []
  const descriptor = ExecutorCapabilityDescriptorSchema.safeParse(active.descriptor)
  if (!descriptor.success) return []
  return executorWholeSuiteOperationKeys(descriptor.data.operationKeys)
}

/** Read all grant rows for revocation, including rows no longer in the policy. */
export const executorGrantedOperationKeys = async (
  tx: Prisma.TransactionClient,
  executorId: string,
  agentId: string,
): Promise<ImplementedExecutorOperationKey[]> => {
  const rows = await tx.executorAgentOperationGrant.findMany({
    where: { executorId, agentId },
    select: { operationKey: true },
  })
  return rows
    .map((row) => ImplementedExecutorOperationKeySchema.safeParse(row.operationKey))
    .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
}

/** Find grants on other machines before the shared logical policy is changed. */
export const executorOperationKeysHeldElsewhere = async (
  prisma: ExecutorMutationClient,
  input: { agentId: string; excludeExecutorId: string; organizationId: string },
): Promise<Set<ImplementedExecutorOperationKey>> => {
  const rows = await prisma.executorAgentOperationGrant.findMany({
    where: {
      agentId: input.agentId,
      executorId: { not: input.excludeExecutorId },
      state: 'allowed',
      executor: { organizationId: input.organizationId },
    },
    select: { operationKey: true },
  })
  const held = new Set<ImplementedExecutorOperationKey>()
  for (const row of rows) {
    const parsed = ImplementedExecutorOperationKeySchema.safeParse(row.operationKey)
    if (parsed.success) held.add(parsed.data)
  }
  return held
}

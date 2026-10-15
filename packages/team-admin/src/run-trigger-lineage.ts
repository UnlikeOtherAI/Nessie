import type { Prisma, PrismaClient, Run } from '@prisma/client'

export type RunTriggerDeliveryReference = { triggerId: string; triggerDeliveryId: string; sourceRunId: string }
type LineageRun = Pick<Run, 'id' | 'triggerId' | 'triggerDeliveryId' | 'continuationOfRunId' | 'principalUserId'>

/**
 * A receipt owns one initial run. Physical continuations retain that receipt
 * through their durable lineage, never by claiming its unique dispatch slot.
 * Missing or inconsistent ancestry grants no trigger authority.
 */
export const resolveRunTriggerDelivery = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { runId: string; agentId: string; threadId: string; organizationId: string },
): Promise<RunTriggerDeliveryReference | null> => {
  const visited = new Set<string>()
  let runId: string | null = input.runId
  let triggerId: string | null = null
  let principalUserId: string | null | undefined
  while (runId && visited.size < 64) {
    if (visited.has(runId)) return null
    visited.add(runId)
    const run: LineageRun | null = await prisma.run.findFirst({
      where: { id: runId, agentId: input.agentId, threadId: input.threadId,
        thread: { channel: { organizationId: input.organizationId } } },
      select: { id: true, triggerId: true, triggerDeliveryId: true,
        continuationOfRunId: true, principalUserId: true },
    })
    if (!run) return null
    if (principalUserId === undefined) principalUserId = run.principalUserId
    else if (run.principalUserId !== principalUserId) return null
    if (run.triggerId) {
      if (triggerId && triggerId !== run.triggerId) return null
      triggerId = run.triggerId
    }
    if (run.triggerDeliveryId) return run.triggerId && run.triggerId === triggerId
      ? { triggerId: run.triggerId, triggerDeliveryId: run.triggerDeliveryId, sourceRunId: run.id } : null
    runId = run.continuationOfRunId
  }
  return null
}

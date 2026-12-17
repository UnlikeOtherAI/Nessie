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

/**
 * The receipt a run's occurrence holds, as `isOccurrenceThread` reads it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1). A
 * continuation, resume, delegation return or goal turn inherits `triggerId`
 * but not the delivery, so the receipt is found through the lineage, which
 * keeps every run of it in this one thread. Null when no receipt holds the
 * run: the caller then compares with the target, as it always did.
 */
export const resolveRunOccurrenceDelivery = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { runId: string; agentId: string; threadId: string; organizationId: string },
): Promise<{ runThreadId: string | null } | null> => {
  const lineage = await resolveRunTriggerDelivery(prisma, input)
  if (!lineage) return null
  return prisma.agentTriggerDelivery.findFirst({
    where: { id: lineage.triggerDeliveryId, triggerId: lineage.triggerId },
    select: { runThreadId: true },
  })
}

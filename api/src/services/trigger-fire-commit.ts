import type { Prisma, PrismaClient } from '@prisma/client'
import { TriggerOperationChanged } from './trigger-operation-scope.js'
import type { DispatchTriggerResult } from './trigger-shared.js'

export const commitTriggerFire = async (
  tx: Prisma.TransactionClient,
  triggerId: string,
  admittedWhere: Prisma.AgentTriggerWhereInput | undefined,
): Promise<void> => {
  const data = { lastFiredAt: new Date() }
  if (!admittedWhere) {
    await tx.agentTrigger.update({ where: { id: triggerId }, data })
    return
  }
  const committed = await tx.agentTrigger.updateMany({ where: admittedWhere, data })
  if (!committed.count) throw new TriggerOperationChanged()
}

/** A failed Run keeps its receipt and requires a new click with a new dedupe key. */
export const recordManualTriggerDispatchFailure = async (
  prisma: PrismaClient,
  input: {
    admittedWhere: Prisma.AgentTriggerWhereInput | undefined
    dedupeKey: string | undefined
    error: unknown
    payload: Prisma.InputJsonValue
    triggerId: string
  },
): Promise<DispatchTriggerResult> => {
  try {
    await prisma.$transaction(async tx => {
      const recorded = await tx.agentTriggerDelivery.createMany({
        data: {
          dedupeKey: input.dedupeKey,
          errorMessage: input.error instanceof Error ? input.error.message : String(input.error),
          nextRetryAt: null,
          payload: input.payload,
          source: 'manual',
          status: 'failed',
          triggerId: input.triggerId,
        },
        skipDuplicates: true,
      })
      // Fence the receipt in its own transaction without changing the trigger's health.
      if (recorded.count && input.admittedWhere) {
        const claimed = await tx.agentTrigger.updateMany({
          where: input.admittedWhere,
          data: { healthRevision: { increment: 0 } },
        })
        if (!claimed.count) throw new TriggerOperationChanged()
      }
    })
  } catch (error) {
    if (error instanceof TriggerOperationChanged) return { kind: 'rejected', reason: 'trigger_not_found' }
    throw error
  }
  return { kind: 'rejected', reason: 'manual_dispatch_failed' }
}

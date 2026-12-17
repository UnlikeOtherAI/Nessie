import type { Prisma, PrismaClient } from '@prisma/client'
import { lockTriggerLaunchRevision, StaleTriggerLaunchError } from '@nessie/db'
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
    manualAuthority?: Prisma.InputJsonObject | undefined
    launchRevision: string
    payload: Prisma.InputJsonValue
    /** The thread this occurrence was given, stamped with its failure; null where a workflow runs it. */
    runThreadId: string | null
    triggerId: string
    visibilityRevision: string | null
  },
): Promise<DispatchTriggerResult> => {
  try {
    await prisma.$transaction(async tx => {
      await lockTriggerLaunchRevision(tx, input.triggerId, input.launchRevision)
      const recorded = await tx.agentTriggerDelivery.createMany({
        data: {
          dedupeKey: input.dedupeKey,
          errorMessage: input.error instanceof Error ? input.error.message : String(input.error),
          launchRevision: input.launchRevision,
          manualAuthority: input.manualAuthority,
          nextRetryAt: null,
          payload: input.payload,
          runThreadId: input.runThreadId,
          source: 'manual',
          status: 'failed',
          triggerId: input.triggerId,
          visibilityRevision: input.visibilityRevision,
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
    if (error instanceof StaleTriggerLaunchError) {
      return { kind: 'rejected', reason: input.admittedWhere ? 'trigger_not_found' : 'trigger_paused' }
    }
    throw error
  }
  return { kind: 'rejected', reason: 'manual_dispatch_failed' }
}

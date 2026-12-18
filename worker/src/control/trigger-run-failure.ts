import type { Prisma, PrismaClient } from '@prisma/client'
import { QueueRetryAfterError } from '@nessie/runtime'
import { triggerVisibilityRevision } from '@nessie/schemas'
import { recordDeliveryFailure } from './trigger-delivery-retry.js'
import { recordTriggerHealthFailureInTransaction } from './trigger-health.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'
import type { RetryContext } from './trigger-run.js'

/**
 * A dispatch that threw: a retryable failed delivery (outside the rolled-back
 * transaction), plus the trigger's health when the failure is a classified
 * authority loss. Shared with the ticket dispatcher.
 */
export const recordTriggerRunFailure = async (
  prisma: PrismaClient,
  input: {
    dedupeKey?: string
    error: unknown
    publisherJobId?: string
    launchRevision?: string
    payload: Prisma.InputJsonValue
    retry?: RetryContext
    /** The thread the failed occurrence was given; stamped when this records it fresh, never on a retry. */
    runThreadId?: string
    source: string
    triggerId: string
    config?: unknown
  },
): Promise<void> => {
  const classified = input.error instanceof TriggerLaunchOriginError ? input.error : undefined
  const deferred = input.error instanceof QueueRetryAfterError ? input.error : null
  const record = (db: Pick<Prisma.TransactionClient, 'agentTriggerDelivery'>) => recordDeliveryFailure(db, {
    publisherJobId: input.publisherJobId,
    visibilityRevision: input.config === undefined ? undefined : triggerVisibilityRevision(input.config) ?? null,
    dedupeKey: input.dedupeKey,
    error: input.error,
    existingDeliveryId: input.retry?.reuseDeliveryId,
    retryLeaseUntil: input.retry?.retryLeaseUntil,
    launchRevision: input.launchRevision,
    payload: input.payload,
    retryCount: input.retry?.retryCount ?? 0,
    runThreadId: input.runThreadId,
    retryable: !classified,
    preserveRetryBudget: !!classified || deferred !== null,
    classifiedHealthFailure: !!classified,
    ...(deferred ? { deferralMs: deferred.delayMs } : {}),
    source: input.source,
    triggerId: input.triggerId,
  })
  if (!classified) { await record(prisma); return }
  await prisma.$transaction(async tx => {
    // Resume and retirement both lock the rule before its retry delivery.
    const [rule] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM agent_triggers WHERE id = ${input.triggerId}::uuid FOR NO KEY UPDATE`
    if (!rule || !await record(tx)) return
    await recordTriggerHealthFailureInTransaction(tx, {
      launchRevision: input.launchRevision,
      error: classified,
      triggerId: input.triggerId,
      expectedConfig: input.config,
    })
  })
}

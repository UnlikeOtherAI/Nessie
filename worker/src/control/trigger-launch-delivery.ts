import type { Prisma } from '@prisma/client'
import { lockTriggerLaunchRevision, StaleTriggerLaunchError } from '@nessie/db'
import type { RetryContext } from './trigger-run.js'

// Create the delivery for a fresh fire, or reuse+reset the row when retrying.
export const upsertDelivery = async (
  tx: Prisma.TransactionClient,
  input: {
    publisherJobId?: string
    dedupeKey?: string
    launchRevision: string
    visibilityRevision?: string | null
    payload: Prisma.InputJsonValue
    retry?: RetryContext
    /**
     * Stamped on a fresh occurrence only; a retry keeps the thread its occurrence was first given. Null where the
     * thread is not known when the row is written (a workflow run, a document review decided afterwards).
     */
    runThreadId: string | null
    source: string
    triggerId: string
  },
): Promise<{ id: string }> => {
  await lockTriggerLaunchRevision(tx, input.triggerId, input.launchRevision, input.retry?.settledSchedulerRetry)
  if (input.retry?.reuseDeliveryId) {
    const updated = await tx.agentTriggerDelivery.updateMany({
      where: { id: input.retry.reuseDeliveryId, triggerId: input.triggerId, launchRevision: input.launchRevision,
        visibilityRevision: input.visibilityRevision, status: 'failed', nextRetryAt: input.retry.retryLeaseUntil },
      data: {
        payload: input.payload,
        source: input.source,
        status: 'pending',
        errorMessage: null,
        nextRetryAt: null,
      },
    })
    if (!updated.count) throw new StaleTriggerLaunchError('This delivery is already settled.')
    return { id: input.retry.reuseDeliveryId }
  }

  return tx.agentTriggerDelivery.create({
    data: {
      eventPublisher: input.publisherJobId ? { queueJobId: input.publisherJobId } : undefined,
      dedupeKey: input.dedupeKey,
      launchRevision: input.launchRevision,
      visibilityRevision: input.visibilityRevision,
      payload: input.payload,
      runThreadId: input.runThreadId,
      source: input.source,
      status: 'pending',
      triggerId: input.triggerId,
    },
    select: { id: true },
  })
}

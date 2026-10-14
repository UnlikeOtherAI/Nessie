import type { Prisma } from '@prisma/client'
import { lockLocalInferenceRun } from '@nessie/runtime'
import { ExecutorInferenceSourceSchema, sameExecutorInferenceSource } from '@nessie/schemas'
import { lockRootInferenceReservationInTransaction, readRootInferenceReservationState,
  settleRootInferenceInTransaction } from './goal-budget.js'

/** Serialize interruption against durable acceptance in root/run/attempt order. */
export const reconcilePersonalInferenceAttemptInterruption = async (
  tx: Prisma.TransactionClient, attemptId: string,
): Promise<boolean> => {
  const identity = await tx.localInferenceAttempt.findFirst({ where: { id: attemptId }, select: {
    rootReservationRunId: true, rootReservationInvocationId: true, runId: true,
  } })
  if (!identity?.rootReservationRunId || !identity.rootReservationInvocationId) return false
  await lockRootInferenceReservationInTransaction(tx, identity.rootReservationRunId)
  const run = await lockLocalInferenceRun(tx, identity.runId)
  await tx.$queryRaw`SELECT id FROM local_inference_attempts WHERE id = ${attemptId}::uuid FOR UPDATE`
  const attempt = await tx.localInferenceAttempt.findFirst({ where: { id: attemptId } })
  if (!attempt || attempt.runId !== identity.runId
    || attempt.rootReservationRunId !== identity.rootReservationRunId
    || attempt.rootReservationInvocationId !== identity.rootReservationInvocationId) return false
  const source = ExecutorInferenceSourceSchema.safeParse(attempt.inferenceSource)
  if (!source.success || source.data.kind !== 'chatgpt') return false
  if (attempt.acceptedAt === null) {
    // A repeated closed/unused reconciliation cannot lock a reused transport slot again.
    if (await readRootInferenceReservationState(tx, identity.rootReservationRunId,
      identity.rootReservationInvocationId) === 'unused') return false
    // Closing the dispatch/lease authority under the same locks as accept makes nondispatch irrevocable.
    // The personal host awaits durable acceptance ACK before invoking any provider request.
    const closed = await tx.localInferenceAttempt.updateMany({ where: { id: attempt.id, acceptedAt: null,
      dispatchFence: attempt.dispatchFence, state: { in: ['queued', 'leased', 'cancelled', 'expired', 'failed'] } },
      data: { state: 'cancelled', terminalAt: new Date(), failureReason: 'personal_not_accepted' } })
    if (closed.count !== 1) return false
    if (attempt.resourceAdmissionId) {
      const original = await tx.inferenceResourceAdmission.findUnique({ where: { id: attempt.resourceAdmissionId } })
      if (original) {
        await tx.$queryRaw`SELECT id FROM local_inference_resources WHERE id = ${original.resourceId}::uuid FOR UPDATE`
        const admission = await tx.inferenceResourceAdmission.findUnique({ where: { id: original.id } })
        const resource = await tx.localInferenceResource.findUnique({ where: { id: original.resourceId } })
        const resourceSource = ExecutorInferenceSourceSchema.safeParse(resource?.inferenceSource)
        if (admission?.attemptId === attempt.id && admission.runId === attempt.runId
          && admission.fence === original.fence && resourceSource.success
          && sameExecutorInferenceSource(source.data, resourceSource.data)) {
          const owner = await tx.run.findUnique({ where: { id: attempt.runId },
            select: { inferenceResourceAdmissionId: true } })
          await tx.inferenceResourceAdmission.update({ where: { id: admission.id }, data: {
            attemptId: null, confirmedAt: null,
            state: run && owner?.inferenceResourceAdmissionId === admission.id ? 'reserved' : 'released',
          } })
          await tx.localInferenceAttempt.updateMany({ where: { id: attempt.id, personalTransportReleasedAt: null },
            data: { personalTransportReleasedAt: new Date() } })
        }
      }
    }
    await settleRootInferenceInTransaction(tx, { rootRunId: identity.rootReservationRunId,
      invocationId: identity.rootReservationInvocationId, status: 'unused' })
    return false
  }
  await settleRootInferenceInTransaction(tx, { rootRunId: identity.rootReservationRunId,
    invocationId: identity.rootReservationInvocationId, status: 'unknown' })
  return await readRootInferenceReservationState(tx, identity.rootReservationRunId,
    identity.rootReservationInvocationId) === 'unknown'
}


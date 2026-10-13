import type { Prisma } from '@prisma/client'
import {
  ExecutorInferenceSourceSchema, sameExecutorInferenceSource, type ExecutorInferenceSource,
} from '@nessie/schemas'
import {
  claimLocalInferenceAttemptAdmission, inspectLocalInferenceAttemptLifecycle,
  notifyLocalInferenceAttempt, openLocalInferenceAttempt, type EncryptionKeyRingInput,
} from '@nessie/runtime'

/**
 * A host's claim for work under its poll token. Lost-answer replay retains its
 * exact settlement identity but never revives expired work; a new lease is
 * stamped and announced in the transaction that grants it.
 */
export const pollLocalInferenceAttempt = async (tx: Prisma.TransactionClient, input: {
  hostId: string; requestId: string; encryptionKeyRing: EncryptionKeyRingInput;
  inferenceSource?: ExecutorInferenceSource
}) => {
  const previous = await tx.localInferenceAttempt.findUnique({ where: { pollRequestId: input.requestId } })
  if (previous) {
    if (previous.hostId !== input.hostId || !previous.encryptedRequest || !previous.resourceAdmissionId) return null
    const source = ExecutorInferenceSourceSchema.parse(previous.inferenceSource ?? { kind: 'local_weights' })
    if (!sameExecutorInferenceSource(input.inferenceSource, source)) return null
    const lifecycle = await inspectLocalInferenceAttemptLifecycle(tx, { attemptId: previous.id, hostId: input.hostId })
    const admission = await tx.inferenceResourceAdmission.findUnique({ where: { id: previous.resourceAdmissionId } })
    if (!admission || admission.attemptId !== previous.id || admission.state !== 'running') return null
    const active = await tx.localInferenceHost.findFirst({
      where: { id: input.hostId, pausedAt: null, revokedAt: null }, select: { id: true },
    })
    const resource = await tx.localInferenceResource.findUnique({ where: { id: admission.resourceId } })
    return {
      admission: { ...(source.kind === 'chatgpt' ? { inferenceSource: source } : {}),
        admissionId: admission.id, fence: admission.fence, resourceId: admission.resourceId },
      dispatchFence: lifecycle.state === 'active' && active && resource && !resource.pausedAt && !resource.healthReason
        ? previous.dispatchFence : null,
      request: openLocalInferenceAttempt<Record<string, unknown>>(input.encryptionKeyRing, previous.encryptedRequest),
    }
  }
  const active = await tx.localInferenceHost.findFirst({
    where: { id: input.hostId, pausedAt: null, revokedAt: null }, select: { inferenceResourceId: true },
  })
  if (!active?.inferenceResourceId) return null
  const candidates = await tx.localInferenceAttempt.findMany({
    where: { hostId: input.hostId, state: { in: ['queued', 'leased'] } },
    orderBy: { createdAt: 'asc' }, select: { id: true }, take: 100,
  })
  for (const candidate of candidates) {
    const { state, attempt } = await inspectLocalInferenceAttemptLifecycle(tx, {
      attemptId: candidate.id, hostId: input.hostId,
    })
    if (state !== 'active' || !attempt?.encryptedRequest || attempt.resourceAdmissionId) continue
    const source = ExecutorInferenceSourceSchema.parse(attempt.inferenceSource ?? { kind: 'local_weights' })
    if (!sameExecutorInferenceSource(input.inferenceSource, source)) continue
    const admission = await claimLocalInferenceAttemptAdmission(tx, {
      attemptId: attempt.id, resourceId: active.inferenceResourceId, runId: attempt.runId, inferenceSource: source,
    })
    if (admission.kind !== 'admitted') continue
    const now = new Date()
    const leased = await tx.localInferenceAttempt.updateMany({
      where: { id: attempt.id, deadlineAt: { gt: now }, state: { in: ['queued', 'leased'] } },
      data: {
        leaseExpiresAt: new Date(now.getTime() + 60_000), leasedAt: now, pollRequestId: input.requestId, state: 'leased',
      },
    })
    if (leased.count !== 1) throw new Error('Inference attempt changed while its resource was locked.')
    await notifyLocalInferenceAttempt(tx, {
      attemptId: attempt.id, event: 'leased', hostId: input.hostId, resourceId: active.inferenceResourceId,
    })
    return {
      admission: admission.admission, dispatchFence: attempt.dispatchFence,
      request: openLocalInferenceAttempt<Record<string, unknown>>(input.encryptionKeyRing, attempt.encryptedRequest),
    }
  }
  return null
}

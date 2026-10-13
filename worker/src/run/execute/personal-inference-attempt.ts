import type { Prisma, PrismaClient } from '@prisma/client'
import { lockLocalInferenceRun } from '@nessie/runtime'
import {
  ExecutorInferenceSourceSchema, sameExecutorInferenceSource, PersonalInferenceDelegationSnapshotSchema,
  type LocalInferenceAttemptRequest, type PersonalInferenceRunSnapshot,
} from '@nessie/schemas'
import { reserveRootInferenceInTransaction, rootInferenceInvocationId, settleRootInferenceInTransaction,
  lockRootInferenceReservationInTransaction, readRootInferenceReservationState } from '@nessie/team-admin'

/** Project only the physical run ID; the admitted owner/source/root are immutable. */
export const personalInferenceRequestAuthority = (pin: PersonalInferenceRunSnapshot, runId: string) => ({
  inferenceSource: pin.inferenceSource, personalAuthority: { ...pin.personalAuthority, runId },
})

/** Root reservation and original attempt association commit before any queue/socket dispatch. */
export const reservePersonalInferenceAttempt = async (
  tx: Prisma.TransactionClient, request: LocalInferenceAttemptRequest, pin: PersonalInferenceRunSnapshot,
) => {
  const host = await tx.localInferenceHost.findFirst({ where: { id: request.hostId,
    organizationId: pin.personalAuthority.principal.organizationId,
    custodianUserId: pin.personalAuthority.principal.ownerUserId,
    role: 'chatgpt', personalProfileId: pin.inferenceSource.profileId,
    personalTeamId: pin.personalAuthority.principal.teamId,
    connectionEpoch: request.hostEpoch, pausedAt: null, revokedAt: null,
  }, select: { executorId: true, personalDelegation: true, publicKeyFingerprint: true, publicKey: true } })
  const delegation = host?.personalDelegation
  if (!host?.executorId || !delegation || delegation.revokedAt || delegation.receiptOnlyAt
    || delegation.expiresAt <= new Date() || delegation.publicKeyFingerprint !== host.publicKeyFingerprint
    || delegation.publicKey !== host.publicKey || delegation.profileId !== pin.inferenceSource.profileId) {
    throw new Error('The personal inference delegation changed before dispatch.')
  }
  const principal = pin.personalAuthority.principal
  for (const key of Object.keys(principal) as Array<keyof typeof principal>) {
    if (delegation[key] !== principal[key]) throw new Error('The personal inference principal changed before dispatch.')
  }
  const parent = await tx.executor.findFirst({ where: { id: host.executorId, removedAt: null, status: 'online',
    activeConnectionEpoch: delegation.parentConnectionEpoch, organizationId: principal.organizationId,
    pairingOwnerUserId: principal.ownerUserId, pairingTeamId: principal.teamId }, select: { id: true } })
  if (!parent) throw new Error('The personal inference parent connection changed before dispatch.')
  const personalDelegationSnapshot = PersonalInferenceDelegationSnapshotSchema.parse({
    delegationId: delegation.id, executorId: host.executorId,
    parentConnectionEpoch: delegation.parentConnectionEpoch.toString(),
    publicKeyFingerprint: delegation.publicKeyFingerprint,
  })
  const rootReservationRunId = pin.personalAuthority.rootRunId
  const rootReservationInvocationId = rootInferenceInvocationId(request.runId, request.invocationId)
  await reserveRootInferenceInTransaction(tx, { rootRunId: rootReservationRunId,
    invocationId: rootReservationInvocationId,
    inputTokens: new TextEncoder().encode(JSON.stringify({
      messages: request.messages, tools: request.tools,
    })).length + 4096,
    child: request.runId !== rootReservationRunId,
    // No application/provider output cap: the stored reservation explicitly records unboundedTokens:true.
  })
  return { inferenceSource: pin.inferenceSource, personalAuthority: request.personalAuthority!,
    personalDelegationSnapshot, rootReservationRunId, rootReservationInvocationId }
}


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

/** Published accepted calls retain only original liability; never-accepted calls first close authority. */
export const retainPersonalInferenceAttemptUnknown = (
  prisma: PrismaClient, attemptId: string,
): Promise<boolean> => prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, attemptId))

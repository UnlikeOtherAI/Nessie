import type { Prisma, PrismaClient } from '@prisma/client'
import {
  PersonalInferenceDelegationSnapshotSchema,
  type LocalInferenceAttemptRequest, type PersonalInferenceRunSnapshot,
} from '@nessie/schemas'
import { reserveRootInferenceInTransaction, rootInferenceInvocationId,
  reconcilePersonalInferenceAttemptInterruption } from '@nessie/team-admin'

export { reconcilePersonalInferenceAttemptInterruption } from '@nessie/team-admin'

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
    pairingOwnerUserId: principal.ownerUserId, pairingTeamId: principal.teamId },
  select: { id: true, ownerPausedAt: true } })
  if (!parent) throw new Error('The personal inference parent connection changed before dispatch.')
  // Paused on the computer: it refuses new work itself, so nothing is sent to it (`owner_paused`).
  if (parent.ownerPausedAt) throw new Error('The computer\'s owner paused it on the computer.')
  const personalDelegationSnapshot = PersonalInferenceDelegationSnapshotSchema.parse({
    delegationId: delegation.id, executorId: host.executorId,
    parentConnectionEpoch: delegation.parentConnectionEpoch.toString(),
    publicKeyFingerprint: delegation.publicKeyFingerprint,
  })
  const rootReservationRunId = pin.personalAuthority.rootRunId
  const rootReservationInvocationId = rootInferenceInvocationId(request.runId, request.invocationId)
  await reserveRootInferenceInTransaction(tx, { rootRunId: rootReservationRunId, runId: request.runId,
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


/** Published accepted calls retain only original liability; never-accepted calls first close authority. */
export const retainPersonalInferenceAttemptUnknown = (
  prisma: PrismaClient, attemptId: string,
): Promise<boolean> => prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, attemptId))

import type { PrismaClient, Prisma } from '@prisma/client'
import { GoalBudgetStateSchema, rootInferenceInvocationId } from '@nessie/team-admin'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  canonicalExecutorJson, ExecutorInferenceSourceSchema, LocalInferenceAttemptResultReceiptSchema,
  LocalInferenceTerminationSchema, PersonalInferenceAuthoritySchema, PersonalInferenceDelegationSnapshotSchema,
  PersonalInferenceRunSnapshotSchema, personalInferenceAuthorityDecision, sameExecutorInferenceSource,
  type ExecutorInferenceSource, type PersonalInferenceDelegationSnapshot,
} from '@nessie/schemas'
import { personalCompanionKeyFingerprint } from './executor-personal-key.js'
import type { ExecutorPersonalHost } from './executor-personal-daemon-auth.js'

export type PersonalReceiptInput = {
  purpose: 'result' | 'termination'
  body: unknown
  encryptionKeyRing: EncryptionKeyRingInput
}
type ReceiptEnvelope = { connectionEpoch?: string; executorConnectionEpoch?: string; purpose?: string }
export type PersonalReceiptScope = {
  disposition: 'accepted' | 'never_accepted_closed'
  attemptId: string; hostId: string; hostEpoch: number; dispatchFence: number
  runId: string; rootRunId: string; runFence: string; invocationId: string
  bindingId: string; bindingRevision: number; modelDigest: string; requestDigest: string
  rootReservationRunId: string; rootReservationInvocationId: string
  inferenceSource: ExecutorInferenceSource; delegation: PersonalInferenceDelegationSnapshot
}
export type ExecutorPersonalReceiptAuthority = {
  kind: 'personal_receipt'
  parentConnectionEpoch: string
  receipt: PersonalReceiptInput
  envelope: ReceiptEnvelope
  scope: PersonalReceiptScope
}
type Database = PrismaClient | Prisma.TransactionClient

/** Original receipts settle accepted work or dispose of server-closed nondispatch; never authorize new work. */
export const authorizeExecutorPersonalReceipt = async (
  prisma: Database, host: ExecutorPersonalHost, envelope: ReceiptEnvelope, receipt: PersonalReceiptInput,
): Promise<ExecutorPersonalReceiptAuthority | null> => {
  if (host.role !== 'chatgpt' || host.transport !== 'executor' || !host.executorId || !host.publicKey
    || !host.publicKeyFingerprint || !host.personalDelegationId || !host.personalProfileId || !host.personalTeamId
    || envelope.purpose !== receipt.purpose) return null
  try {
    if (personalCompanionKeyFingerprint(host.publicKey) !== host.publicKeyFingerprint) return null
  } catch { return null }
  const currentHost = await prisma.localInferenceHost.findFirst({ where: {
    id: host.id, role: 'chatgpt', transport: 'executor', organizationId: host.organizationId,
    custodianUserId: host.custodianUserId, publicKey: host.publicKey, publicKeyFingerprint: host.publicKeyFingerprint,
    personalProfileId: host.personalProfileId, personalTeamId: host.personalTeamId,
    personalDelegationId: host.personalDelegationId,
  }, select: { id: true } })
  if (!currentHost) return null
  const result = receipt.purpose === 'result' ? LocalInferenceAttemptResultReceiptSchema.safeParse(receipt.body) : null
  const termination = receipt.purpose === 'termination' ? LocalInferenceTerminationSchema.safeParse(receipt.body) : null
  const parsed = result?.success ? result.data : termination?.success ? termination.data : null
  if (!parsed) return null
  const attempt = await prisma.localInferenceAttempt.findFirst({ where: {
    id: parsed.attemptId, hostId: host.id, organizationId: host.organizationId,
  }, select: {
    id: true, acceptedAt: true, state: true, failureReason: true, terminalAt: true,
    rootReservationRunId: true, rootReservationInvocationId: true,
    inferenceSource: true, personalAuthority: true, personalDelegationSnapshot: true,
    hostEpoch: true, runId: true, runFence: true, invocationId: true, bindingId: true,
    modelDigest: true, dispatchFence: true, requestDigest: true, resourceAdmissionId: true,
  } })
  if (!attempt || !attempt.rootReservationRunId
    || !attempt.rootReservationInvocationId) return null
  const disposition: PersonalReceiptScope['disposition'] = attempt.acceptedAt ? 'accepted' : 'never_accepted_closed'
  if (disposition === 'never_accepted_closed') {
    // This is disposal of an irreversibly server-fenced reservation, not a
    // provider settlement. A host's boolean or error cannot manufacture it.
    if (!attempt.terminalAt || !['cancelled', 'expired', 'failed'].includes(attempt.state)
      || attempt.failureReason !== 'personal_not_accepted'
      || attempt.rootReservationInvocationId !== rootInferenceInvocationId(attempt.runId, attempt.invocationId)) {
      return null
    }
    const root = await prisma.run.findFirst({ where: { id: attempt.rootReservationRunId,
      thread: { channel: { organizationId: host.organizationId } } }, select: { goalBudgetState: true } })
    const budget = GoalBudgetStateSchema.safeParse(root?.goalBudgetState)
    const reservations = budget.success ? budget.data.reservations.filter((item) =>
      item.invocationId === attempt.rootReservationInvocationId) : []
    if (reservations.length !== 1 || reservations[0]!.state !== 'unused' || reservations[0]!.calls !== 0
      || reservations[0]!.tokens !== 0 || reservations[0]!.toolCalls !== 0
      || reservations[0]!.activeMs !== 0) return null
    if (termination?.success && !termination.data.confirmed) return null
    if (result?.success && (result.data.result.personalNonacceptance?.kind !== 'not_sent'
      || result.data.result.finishReason !== 'error' || result.data.result.content !== null
      || result.data.result.toolCalls.length !== 0 || result.data.result.usage.inputTokens !== null
      || result.data.result.usage.outputTokens !== null || result.data.result.reasoning
      || result.data.result.responsesContinuation !== undefined)) return null
  }
  const source = ExecutorInferenceSourceSchema.safeParse(attempt.inferenceSource)
  const authority = PersonalInferenceAuthoritySchema.safeParse(attempt.personalAuthority)
  const delegation = PersonalInferenceDelegationSnapshotSchema.safeParse(attempt.personalDelegationSnapshot)
  if (!source.success || source.data.kind !== 'chatgpt' || !authority.success || !delegation.success
    || source.data.profileId !== host.personalProfileId
    || delegation.data.delegationId !== host.personalDelegationId
    || delegation.data.executorId !== host.executorId
    || delegation.data.publicKeyFingerprint !== host.publicKeyFingerprint
    || delegation.data.parentConnectionEpoch !== envelope.executorConnectionEpoch
    || String(attempt.hostEpoch) !== envelope.connectionEpoch || authority.data.runId !== attempt.runId
    || authority.data.rootRunId !== attempt.rootReservationRunId) return null
  const retained = await prisma.executorPersonalInferenceDelegation.findFirst({ where: {
    id: delegation.data.delegationId, executorId: host.executorId, profileId: host.personalProfileId,
    publicKey: host.publicKey, publicKeyFingerprint: host.publicKeyFingerprint,
  } })
  if (!retained) return null
  const principal = { serverOrigin: retained.serverOrigin, identityIssuer: retained.identityIssuer,
    organizationId: retained.organizationId, teamId: retained.teamId,
    ownerUserId: retained.ownerUserId, ownerSubject: retained.ownerSubject }
  const background = authority.data.origin.kind === 'background'
    ? authority.data.origin.backgroundConsentRevision : null
  if (!personalInferenceAuthorityDecision(authority.data, principal, background).allowed
    || principal.organizationId !== host.organizationId || principal.ownerUserId !== host.custodianUserId
    || principal.teamId !== host.personalTeamId) return null
  const run = await prisma.run.findFirst({ where: { id: attempt.runId,
    thread: { channel: { organizationId: host.organizationId } } },
    select: { personalInferenceSnapshot: true } })
  const snapshot = PersonalInferenceRunSnapshotSchema.safeParse(run?.personalInferenceSnapshot)
  if (!snapshot.success || !sameExecutorInferenceSource(source.data, snapshot.data.inferenceSource)
    || snapshot.data.hostId !== host.id || snapshot.data.hostEpoch !== attempt.hostEpoch
    || snapshot.data.bindingId !== attempt.bindingId || snapshot.data.modelDigest !== attempt.modelDigest
    || canonicalExecutorJson({ ...snapshot.data.personalAuthority, runId: attempt.runId })
      !== canonicalExecutorJson(authority.data)) return null
  if (result?.success && (result.data.dispatchFence !== attempt.dispatchFence
    || result.data.result.modelDigest !== attempt.modelDigest
    || !sameExecutorInferenceSource(source.data, result.data.result.inferenceSource))) return null
  if (termination?.success) {
    if (!sameExecutorInferenceSource(source.data, termination.data.inferenceSource)
      || attempt.resourceAdmissionId !== termination.data.admissionId) return null
    const admission = await prisma.inferenceResourceAdmission.findFirst({ where: {
      // Release clears the mutable current attempt pointer. The original attempt
      // retains this admission ID; exact immutable resource/fence/run pins still
      // authenticate an ACK-loss retry without authorizing a newer reservation.
      id: termination.data.admissionId, resourceId: termination.data.resourceId,
      fence: termination.data.fence, runId: attempt.runId,
    }, select: { id: true } })
    if (!admission) return null
  }
  return { kind: 'personal_receipt', parentConnectionEpoch: delegation.data.parentConnectionEpoch,
    receipt, envelope, scope: { disposition, attemptId: attempt.id, hostId: host.id, hostEpoch: attempt.hostEpoch,
      dispatchFence: attempt.dispatchFence, runId: attempt.runId, rootRunId: authority.data.rootRunId,
      runFence: attempt.runFence, invocationId: attempt.invocationId, bindingId: attempt.bindingId,
      bindingRevision: snapshot.data.bindingRevision, modelDigest: attempt.modelDigest,
      requestDigest: attempt.requestDigest,
      rootReservationRunId: attempt.rootReservationRunId,
      rootReservationInvocationId: attempt.rootReservationInvocationId,
      inferenceSource: source.data, delegation: delegation.data } }
}

/** A receipt key is never a live-work key, even if a caller reuses this object. */
export const executorPersonalReceiptStillAuthorized = async (
  tx: Prisma.TransactionClient, host: ExecutorPersonalHost, authority: ExecutorPersonalReceiptAuthority,
  purpose?: string,
): Promise<boolean> => {
  if (purpose !== authority.receipt.purpose || !['result', 'termination'].includes(purpose)) return false
  const current = await authorizeExecutorPersonalReceipt(tx, host, authority.envelope, authority.receipt)
  return current !== null && canonicalExecutorJson(current.scope) === canonicalExecutorJson(authority.scope)
}

import { authorizeBoardResearchAttemptDelivery, type PreparedBoardResearchAttempts } from './board-research-attempt-authority.js'
import { BoardResearchInputAuthoritySchema } from '@nessie/schemas'
import type { LocalInferenceAttempt, Prisma } from '@prisma/client'
import {
  ExecutorInferenceSourceSchema, LocalInferenceAttemptRequestSchema, PersonalInferenceInputAuthoritySchema,
  sameExecutorInferenceSource, type ExecutorInferenceSource,
} from '@nessie/schemas'
import {
  claimLocalInferenceAttemptAdmission, inspectLocalInferenceAttemptLifecycle, LOCAL_CLI_RECONNECTED_BEFORE_PICKUP,
  hashJsonValue, notifyLocalInferenceAttempt, openLocalInferenceAttempt, type EncryptionKeyRingInput,
} from '@nessie/runtime'

/** Decryption follows admission, then exact wire components must match the retained server proof. */
const openAdmittedRequest = (ring: EncryptionKeyRingInput, attempt: LocalInferenceAttempt) => {
  const request = openLocalInferenceAttempt<Record<string, unknown>>(ring, attempt.encryptedRequest!)
  const source = ExecutorInferenceSourceSchema.parse(attempt.inferenceSource ?? { kind: 'local_weights' })
  if (attempt.boardResearchInputAuthority != null) {
    const proof = BoardResearchInputAuthoritySchema.parse(attempt.boardResearchInputAuthority)
    const wire = LocalInferenceAttemptRequestSchema.parse(request)
    if (proof.requestDigest !== attempt.requestDigest || wire.attemptId !== attempt.id || wire.runId !== attempt.runId
      || wire.bindingId !== attempt.bindingId || wire.hostId !== attempt.hostId || wire.hostEpoch !== attempt.hostEpoch
      || wire.runFence !== attempt.runFence || wire.modelDigest !== attempt.modelDigest
      || proof.components.length !== wire.messages.length
      || proof.components.some((component, index) => component.digest !== hashJsonValue(wire.messages[index]))) {
      throw new Error('BOARD_RESEARCH_INPUT_PROOF_CHANGED')
    }
    return wire
  }
  if (source.kind !== 'chatgpt') return request
  const wire = LocalInferenceAttemptRequestSchema.parse(request)
  const proof = PersonalInferenceInputAuthoritySchema.parse(attempt.personalInputAuthority)
  if (wire.attemptId !== attempt.id || wire.runId !== attempt.runId || wire.invocationId !== attempt.invocationId
    || wire.hostId !== attempt.hostId || wire.hostEpoch !== attempt.hostEpoch || wire.bindingId !== attempt.bindingId
    || wire.modelDigest !== attempt.modelDigest || wire.runFence !== attempt.runFence
    || !sameExecutorInferenceSource(wire.inferenceSource, source)
    || hashJsonValue(wire.personalAuthority) !== hashJsonValue(attempt.personalAuthority)
    || proof.requestDigest !== attempt.requestDigest || proof.components.length !== wire.messages.length
    || proof.components.some((component, index) => component.digest !== hashJsonValue(wire.messages[index]))) {
    throw new Error('Personal attempt wire input does not match its immutable admission proof.')
  }
  return request
}

/**
 * A host's claim for work under its poll token. Lost-answer replay retains its
 * exact settlement identity but never revives expired work; a new lease is
 * stamped and announced in the transaction that grants it.
 */
export const pollLocalInferenceAttempt = async (tx: Prisma.TransactionClient, input: {
  hostId: string; requestId: string; encryptionKeyRing: EncryptionKeyRingInput;
  connectionEpoch?: number
  inferenceSource?: ExecutorInferenceSource
  boardResearch?: PreparedBoardResearchAttempts
  authorizePersonalAttempt?: (attemptId: string) => Promise<boolean>
}) => {
  const hostWhere = {
    id: input.hostId,
    pausedAt: null,
    revokedAt: null,
    ...(input.connectionEpoch !== undefined ? { connectionEpoch: input.connectionEpoch } : {}),
  }
  const previous = await tx.localInferenceAttempt.findUnique({ where: { pollRequestId: input.requestId } })
  if (previous) {
    if (previous.hostId !== input.hostId || !previous.encryptedRequest || !previous.resourceAdmissionId) return null
    // Replaying a poll is scoped to the original CLI connection. A late
    // result or termination uses its own receipt path, never a new claim.
    if (input.connectionEpoch !== undefined && previous.hostEpoch !== input.connectionEpoch
      && (await tx.localInferenceHost.findFirst({ where: { id: input.hostId }, select: { role: true } }))
        ?.role === 'local_cli') return null
    if (!await authorizeBoardResearchAttemptDelivery(tx, { hostId: input.hostId, attemptId: previous.id,
      prepared: input.boardResearch })) return null
    const source = ExecutorInferenceSourceSchema.parse(previous.inferenceSource ?? { kind: 'local_weights' })
    if (!sameExecutorInferenceSource(input.inferenceSource, source)) return null
    if (source.kind === 'chatgpt' && !await input.authorizePersonalAttempt?.(previous.id)) return null
    const lifecycle = await inspectLocalInferenceAttemptLifecycle(tx, { attemptId: previous.id, hostId: input.hostId })
    const admission = await tx.inferenceResourceAdmission.findUnique({ where: { id: previous.resourceAdmissionId } })
    if (!admission || admission.attemptId !== previous.id || admission.state !== 'running') return null
    const active = await tx.localInferenceHost.findFirst({
      where: hostWhere, select: { id: true },
    })
    const resource = await tx.localInferenceResource.findUnique({ where: { id: admission.resourceId } })
    return {
      admission: { ...(source.kind === 'chatgpt' ? { inferenceSource: source } : {}),
        admissionId: admission.id, fence: admission.fence, resourceId: admission.resourceId },
      dispatchFence: lifecycle.state === 'active' && active && resource && !resource.pausedAt && !resource.healthReason
        ? previous.dispatchFence : null,
      request: openAdmittedRequest(input.encryptionKeyRing, previous),
    }
  }
  const active = await tx.localInferenceHost.findFirst({
    where: hostWhere, select: { inferenceResourceId: true, role: true, connectionEpoch: true, cliWithdrawnAt: true },
  })
  if (!active?.inferenceResourceId || (active.role === 'local_cli' && active.cliWithdrawnAt)) return null
  const candidates = await tx.localInferenceAttempt.findMany({
    where: { hostId: input.hostId, state: { in: ['queued', 'leased'] } },
    orderBy: { createdAt: 'asc' }, select: { id: true }, take: 100,
  })
  for (const candidate of candidates) {
    if (!await authorizeBoardResearchAttemptDelivery(tx, { hostId: input.hostId, attemptId: candidate.id,
      prepared: input.boardResearch })) continue
    if (input.inferenceSource?.kind === 'chatgpt'
      && !await input.authorizePersonalAttempt?.(candidate.id)) continue
    const { state, attempt } = await inspectLocalInferenceAttemptLifecycle(tx, {
      attemptId: candidate.id, hostId: input.hostId,
    })
    if (state !== 'active' || !attempt?.encryptedRequest || attempt.resourceAdmissionId) continue
    const source = ExecutorInferenceSourceSchema.parse(attempt.inferenceSource ?? { kind: 'local_weights' })
    if (!sameExecutorInferenceSource(input.inferenceSource, source)) continue
    if (active.role === 'local_cli' && attempt.hostEpoch !== active.connectionEpoch) {
      // The run and attempt are locked. Never edit the signed pin or give
      // this connection old bytes. Only an unissued prompt can fail here.
      if (input.connectionEpoch === active.connectionEpoch && attempt.hostEpoch < active.connectionEpoch
        && attempt.dispatchFence === 1
        && attempt.inferenceSource == null && attempt.personalAuthority == null
        && attempt.boardResearchInputAuthority == null) {
        const ended = await tx.localInferenceAttempt.updateMany({
          where: { id: attempt.id, hostId: input.hostId, hostEpoch: attempt.hostEpoch, state: 'queued',
            dispatchFence: attempt.dispatchFence, pollRequestId: null, resourceAdmissionId: null,
            leasedAt: null, leaseExpiresAt: null, acceptedAt: null, firstFrameAt: null, terminalAt: null,
            encryptedResult: null, resultDigest: null, failureReason: null },
          data: { state: 'failed', failureReason: LOCAL_CLI_RECONNECTED_BEFORE_PICKUP, terminalAt: new Date() },
        })
        if (ended.count) await notifyLocalInferenceAttempt(tx, {
          attemptId: attempt.id, event: 'cancelled', hostId: input.hostId, resourceId: active.inferenceResourceId,
        })
      }
      continue
    }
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
      request: openAdmittedRequest(input.encryptionKeyRing, attempt),
    }
  }
  return null
}

import type { Prisma } from '@prisma/client'
import { notifyLocalInferenceAttempt, recordInferenceUsage, sealLocalInferenceAttempt,
  type EncryptionKeyRingInput } from '@nessie/runtime'
import { PersonalInferenceAuthoritySchema, PersonalInferenceRunSnapshotSchema, sameExecutorInferenceSource,
  type LocalInferenceAttemptResultReceipt } from '@nessie/schemas'
import { lockRootInferenceReservationInTransaction, settlePersonalInferenceAttemptUsage } from '@nessie/team-admin'
import type { PersonalReceiptScope } from './executor-personal-receipt-auth.js'

/** Capture/settle only an independently authenticated original accepted receipt; never revive work. */
export const recordPersonalInferenceResult = async (tx: Prisma.TransactionClient, input: {
  scope: PersonalReceiptScope; receipt: LocalInferenceAttemptResultReceipt; digest: string;
  encryptionKeyRing: EncryptionKeyRingInput; stillAuthorized: () => Promise<boolean>
}): Promise<boolean> => {
  const { scope, receipt } = input
  await lockRootInferenceReservationInTransaction(tx, scope.rootReservationRunId)
  await tx.$queryRaw`SELECT id FROM local_inference_attempts WHERE id = ${scope.attemptId}::uuid FOR UPDATE`
  if (!await input.stillAuthorized()) return false
  const attempt = await tx.localInferenceAttempt.findFirst({ where: { id: scope.attemptId,
    hostId: scope.hostId, dispatchFence: scope.dispatchFence,
    acceptedAt: scope.disposition === 'never_accepted_closed' ? null : { not: null },
  } })
  if (!attempt || receipt.attemptId !== attempt.id || receipt.dispatchFence !== attempt.dispatchFence
    || attempt.runId !== scope.runId || attempt.invocationId !== scope.invocationId
    || attempt.hostEpoch !== scope.hostEpoch || attempt.runFence !== scope.runFence
    || attempt.bindingId !== scope.bindingId
    || attempt.modelDigest !== scope.modelDigest || attempt.requestDigest !== scope.requestDigest
    || attempt.rootReservationRunId !== scope.rootReservationRunId
    || attempt.rootReservationInvocationId !== scope.rootReservationInvocationId
    || attempt.modelDigest !== receipt.result.modelDigest
    || !sameExecutorInferenceSource(scope.inferenceSource, receipt.result.inferenceSource)) return false
  if (attempt.resultDigest) return attempt.resultDigest === input.digest
  if (scope.disposition === 'never_accepted_closed') {
    const result = receipt.result
    if (!attempt.terminalAt || attempt.failureReason !== 'personal_not_accepted'
      || !['cancelled', 'expired', 'failed'].includes(attempt.state)) return false
    if (result.personalNonacceptance?.kind !== 'not_sent' || result.finishReason !== 'error'
      || result.content !== null || result.toolCalls.length !== 0 || result.usage.inputTokens !== null
      || result.usage.outputTokens !== null || result.reasoning || result.responsesContinuation) return false
    // Disposal ACK only. Keep the server's terminal fence so an ACK-loss retry is still authenticated.
    const disposed = await tx.localInferenceAttempt.updateMany({ where: { id: attempt.id, acceptedAt: null,
      resultDigest: null, failureReason: 'personal_not_accepted', dispatchFence: scope.dispatchFence },
      data: { resultDigest: input.digest } })
    return disposed.count === 1
  }
  const run = await tx.run.findFirst({ where: { id: attempt.runId,
    thread: { channel: { organizationId: attempt.organizationId } } },
    select: { personalInferenceSnapshot: true, threadId: true } })
  const pin = PersonalInferenceRunSnapshotSchema.safeParse(run?.personalInferenceSnapshot)
  const authority = PersonalInferenceAuthoritySchema.safeParse(attempt.personalAuthority)
  if (!run || !pin.success || !authority.success || pin.data.bindingRevision !== scope.bindingRevision) return false
  const updated = await tx.localInferenceAttempt.updateMany({ where: { id: attempt.id,
    dispatchFence: scope.dispatchFence, acceptedAt: { not: null }, resultDigest: null }, data: {
    encryptedResult: Uint8Array.from(sealLocalInferenceAttempt(input.encryptionKeyRing, receipt.result)),
    resultDigest: input.digest, state: 'completed', terminalAt: new Date(),
  } })
  if (updated.count !== 1) return false
  await settlePersonalInferenceAttemptUsage(tx, attempt, receipt.result)
  await recordInferenceUsage(tx, { attribution: { actorId: authority.data.agent.id, actorType: 'agent',
    agentId: authority.data.agent.id, organizationId: attempt.organizationId, teamId: authority.data.principal.teamId,
    threadId: run.threadId, runId: attempt.runId, requestId: attempt.invocationId,
    personalPlan: { bindingId: attempt.bindingId, hostId: attempt.hostId,
      ownerUserId: authority.data.principal.ownerUserId, inferenceSource: pin.data.inferenceSource },
  }, invocations: [{ invocationId: attempt.invocationId, requestId: attempt.invocationId,
    provider: 'executor/chatgpt', model: pin.data.providerModelId, operationType: 'chat',
    latencyMs: receipt.result.generationMs ?? 0, metadata: { finishReason: receipt.result.finishReason,
      ...(receipt.result.personalNonacceptance
        ? { personalNonacceptance: receipt.result.personalNonacceptance } : {}) },
    usage: { ...(receipt.result.usage.inputTokens === null ? {} : { inputTokens: receipt.result.usage.inputTokens }),
      ...(receipt.result.usage.outputTokens === null ? {} : { outputTokens: receipt.result.usage.outputTokens }) },
  }] })
  const admission = attempt.resourceAdmissionId ? await tx.inferenceResourceAdmission.findUnique({
    where: { id: attempt.resourceAdmissionId }, select: { resourceId: true },
  }) : null
  await notifyLocalInferenceAttempt(tx, { attemptId: attempt.id, event: 'result', hostId: attempt.hostId,
    resourceId: admission?.resourceId ?? null })
  return true
}

import { Prisma, type LocalInferenceAttempt } from '@prisma/client'
import { inspectLocalInferenceAttemptLifecycle, openLocalInferenceAttempt, QueueRetryAfterError } from '@nessie/runtime'
import { LocalInferenceResultSchema, type LocalInferenceAttemptRequest, type LocalInferenceResult } from '@nessie/schemas'
import { reserveRootInferenceInTransaction, rootInferenceInvocationId,
  settleRootInferenceInTransaction } from '@nessie/team-admin'
import type { ExecutionDependencies } from './types.js'

/** The durable attempt, rather than a disposable worker promise, owns local inference usage. */
export const reserveLocalInferenceUsage = async (tx: Prisma.TransactionClient,
  request: LocalInferenceAttemptRequest, rootRunId: string) => {
  const rootReservationInvocationId = rootInferenceInvocationId(request.runId, request.invocationId)
  await reserveRootInferenceInTransaction(tx, { rootRunId, runId: request.runId,
    invocationId: rootReservationInvocationId,
    inputTokens: request.numCtx,
    maxOutputTokens: request.maxOutputTokens, child: request.runId !== rootRunId })
  return { rootReservationRunId: rootRunId, rootReservationInvocationId }
}

/** Read only the authenticated original receipt; this never authorizes another model request. */
export const settleLocalInferenceUsage = async (tx: Prisma.TransactionClient,
  attempt: LocalInferenceAttempt, result: LocalInferenceResult): Promise<void> => {
  const run = await tx.run.findUniqueOrThrow({ where: { id: attempt.runId },
    select: { id: true, goalBudgetRootRunId: true, delegationRootRunId: true } })
  const rootRunId = run.goalBudgetRootRunId ?? run.delegationRootRunId ?? run.id
  if (attempt.state !== 'completed' || attempt.personalAuthority || !attempt.rootReservationRunId
    || attempt.rootReservationRunId !== rootRunId || !attempt.rootReservationInvocationId
    || attempt.rootReservationInvocationId !== rootInferenceInvocationId(attempt.runId, attempt.invocationId)
    || result.modelDigest !== attempt.modelDigest || result.inferenceSource
    || result.remoteHost !== null || result.remoteModel !== null) {
    throw new Error('Local usage receipt does not match its original reservation')
  }
  const known = result.usage.inputTokens !== null && result.usage.outputTokens !== null
    && result.generationMs !== undefined
  await settleRootInferenceInTransaction(tx, { rootRunId: attempt.rootReservationRunId,
    invocationId: attempt.rootReservationInvocationId, status: known ? 'confirmed' : 'unknown',
    ...(known ? { inputTokens: result.usage.inputTokens!, outputTokens: result.usage.outputTokens!,
      activeMs: result.generationMs! } : {}) })
}

/** Run before takeover admission, while receipt-only reads can still recover the original work. */
export const reconcileLocalInferenceUsage = async (deps: ExecutionDependencies,
  runId: string): Promise<void> => {
  const keyRing = deps.atRestEncryptionKeyRing
  if (!keyRing) return
  const attempts = await deps.prisma.localInferenceAttempt.findMany({ where: {
    runId, rootReservationInvocationId: { not: null }, personalAuthority: { equals: Prisma.DbNull },
  } })
  for (let attempt of attempts) {
    if (attempt.state === 'queued' || attempt.state === 'leased' || attempt.state === 'accepted') {
      const lifecycle = await deps.prisma.$transaction(tx =>
        inspectLocalInferenceAttemptLifecycle(tx, { attemptId: attempt.id }))
      if (lifecycle.state !== 'active') {
        if (!lifecycle.attempt) continue
        attempt = lifecycle.attempt
      } else {
        throw new QueueRetryAfterError('Waiting for the original local inference receipt', 1000)
      }
    }
    if (attempt.state !== 'completed' || !attempt.encryptedResult) continue
    const result = LocalInferenceResultSchema.parse(openLocalInferenceAttempt(keyRing, attempt.encryptedResult))
    await deps.prisma.$transaction(tx => settleLocalInferenceUsage(tx, attempt, result))
  }
}

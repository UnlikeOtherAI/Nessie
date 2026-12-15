import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { InferenceResult } from '@nessie/runtime'
import { reserveRootInference, rootInferenceInvocationId, settleRootInference } from '@nessie/team-admin'
import { reserveChildInferenceAfterSibling, rethrowRootBudgetAdmission } from './root-budget-retry.js'
import { invocationExecutionOf, startRootInvocationLease } from './root-invocation-lease.js'
import { runInterruptionOf } from './run-control.js'

/** One inference reservation/owned receipt lifetime around the actual provider promise. */
export const runRootBudgetedInference = async (prisma: PrismaClient, input: {
  rootRunId: string; runId: string; inputTokens: number; maxOutputTokens?: number;
  child: boolean; signal?: AbortSignal; control?: AbortSignal
}, work: (maxOutputTokens: number | undefined) => Promise<InferenceResult>): Promise<InferenceResult> => {
  const invocationId = rootInferenceInvocationId(input.runId, randomUUID())
  const execution = invocationExecutionOf(input.runId)
  const admission = { ...input, invocationId, execution }
  const reservation = input.child
    ? await reserveChildInferenceAfterSibling(prisma, admission, input.signal)
    : await reserveRootInference(prisma, admission).catch(rethrowRootBudgetAdmission)
  const stopLease = startRootInvocationLease(prisma, invocationId, execution)
  const startedAt = Date.now()
  try {
    let result: InferenceResult
    try { result = await work(reservation.maxOutputTokens) }
    catch (error) {
      // A call that failed keeps its full reservation as unknown liability. That
      // is metering: the failure is classified and retried like any other, and
      // later calls are admitted as usual.
      const interrupted = runInterruptionOf(input.control) !== null
      await settleRootInference(prisma, interrupted
        ? { rootRunId: input.rootRunId, invocationId, execution, status: 'confirmed', inputTokens: input.inputTokens,
          outputTokens: reservation.maxOutputTokens ?? 0, activeMs: Date.now() - startedAt }
        : { rootRunId: input.rootRunId, invocationId, execution, status: 'unknown' })
      throw error
    }
    const usage = result.invocations.map(invocation => invocation.usage)
    const complete = usage.length > 0 && usage.every(entry =>
      typeof entry.inputTokens === 'number' && typeof entry.outputTokens === 'number')
    await settleRootInference(prisma, { rootRunId: input.rootRunId, invocationId, execution,
      status: complete ? 'confirmed' : 'unknown',
      ...(complete ? {
        inputTokens: usage.reduce((sum, entry) => sum + (entry.inputTokens ?? 0)
          + (entry.cacheReadTokens ?? 0) + (entry.cacheWriteTokens ?? 0), 0),
        outputTokens: usage.reduce((sum, entry) => sum + (entry.outputTokens ?? 0), 0),
        activeMs: Date.now() - startedAt,
      } : {}),
    })
    return result
  } finally { stopLease() }
}

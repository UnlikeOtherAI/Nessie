import { QueueRetryAfterError } from '@nessie/runtime'
import { GoalBudgetError, reserveRootInference, RunInvocationFencedError } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { RunFencedError } from './lifecycle.js'

/** A concurrent reservation is temporary contention, not a failed tool or exhausted Goal. */
export const rethrowRootBudgetAdmission = (error: unknown): never => {
  if (error instanceof RunInvocationFencedError) throw new RunFencedError(error.runId)
  if (error instanceof GoalBudgetError && error.code === 'GOAL_CAPACITY_HELD') {
    const retry = new QueueRetryAfterError('Shared root capacity is reserved by another active call', 1000,
      { cause: error })
    // Tool batches must preserve this control signal through the existing queue/lease path.
    Object.assign(retry, { fatalToolExecution: true })
    throw retry
  }
  throw error
}

/** Sibling inference holds are temporary. Wait at the admission boundary, not
 * by replaying the whole delegate tool and its already completed child work. */
export const reserveChildInferenceAfterSibling = async (prisma: PrismaClient,
  input: Parameters<typeof reserveRootInference>[1], signal?: AbortSignal,
  maxWaitMs = 60_000): ReturnType<typeof reserveRootInference> => {
  const deadline = Date.now() + maxWaitMs
  for (;;) {
    signal?.throwIfAborted()
    try {
      return await reserveRootInference(prisma, input)
    } catch (error) {
      if (!(error instanceof GoalBudgetError) || error.code !== 'GOAL_CAPACITY_HELD') throw error
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw error
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(done, Math.min(1000, remaining))
        function done() { signal?.removeEventListener('abort', stopped); resolve() }
        function stopped() { clearTimeout(timer); signal?.removeEventListener('abort', stopped)
          reject(signal?.reason ?? new Error('Child inference wait aborted')) }
        signal?.addEventListener('abort', stopped, { once: true })
        if (signal?.aborted) stopped()
      })
    }
  }
}

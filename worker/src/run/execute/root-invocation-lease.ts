import type { PrismaClient } from '@prisma/client'
import { renewRunInvocationLease, RUN_INVOCATION_RENEW_MS, type RunInvocationExecution } from '@nessie/team-admin'
import { invocationExecutorToken } from './lifecycle.js'

export const invocationExecutionOf = (runId: string): RunInvocationExecution | undefined => {
  const executorToken = invocationExecutorToken(runId)
  return executorToken ? { runId, executorToken } : undefined
}

/** Owned by the actual call promise, not the loop's drain/expiry race. */
export const startRootInvocationLease = (prisma: PrismaClient, id: string,
  execution: RunInvocationExecution | undefined): (() => void) => {
  if (!execution) return () => undefined
  let renewing = false
  const stop = () => clearInterval(timer)
  const timer = setInterval(() => {
    if (renewing) return
    renewing = true
    void renewRunInvocationLease(prisma, { id, execution })
      .then(owned => { if (!owned) stop() })
      .catch(() => console.warn('[worker] invocation lease renewal unavailable; ownership remains bounded'))
      .finally(() => { renewing = false })
  }, RUN_INVOCATION_RENEW_MS)
  timer.unref()
  return stop
}

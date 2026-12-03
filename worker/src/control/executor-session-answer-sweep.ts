import { withSweepLock } from '@nessie/db'
import { expireSessionActionSecrets, pruneExecutorSessionTranscripts } from '@nessie/executor-manage'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'

export const EXECUTOR_SESSION_ANSWER_SWEEP_LOCK = 'executor-session-answer-expiry'
export const EXECUTOR_SESSION_ANSWER_SWEEP_INTERVAL_MS = 60_000

/**
 * A coding-session answer's sealed value lives ten minutes even when its
 * computer never reports again (docs/executor-protocol/live-sessions.md →
 * "Answers"). One walk per tick across all replicas, under `withSweepLock`.
 */
export const startExecutorSessionAnswerSweep = (deps: WorkerSweepDeps): (() => void) => {
  let inFlight = false
  const interval = setInterval(() => {
    if (inFlight || deps.abortSignal.aborted) return
    inFlight = true
    void withSweepLock(deps.pool, EXECUTOR_SESSION_ANSWER_SWEEP_LOCK, async () => {
      await expireSessionActionSecrets(deps.prisma)
      await pruneExecutorSessionTranscripts(deps.prisma)
    })
      .catch((error: unknown) => console.error('[worker.executor-session-answer-expiry] failed', error))
      .finally(() => { inFlight = false })
  }, EXECUTOR_SESSION_ANSWER_SWEEP_INTERVAL_MS)
  interval.unref?.()
  return () => clearInterval(interval)
}

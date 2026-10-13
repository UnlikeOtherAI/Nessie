import type { PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { resolveCommsSmsRuntime, sweepSmsApplicationReviews } from '@nessie/team-admin'

/** How often the worker asks the provider about applications still under review. */
export const SMS_APPLICATION_REVIEW_SWEEP_MS = 10 * 60_000

/**
 * Every ten minutes, one replica asks the provider about the number applications still under review, so a
 * decision reaches Nessie without anybody pressing Check status. Runs only where the SMS provider is configured,
 * and one pass at a time per replica as well as across them.
 */
export const startSmsApplicationReviewSweep = (deps: {
  prisma: PrismaClient; pool: SweepLockPool; abortSignal: AbortSignal
}): (() => void) => {
  const sms = resolveCommsSmsRuntime({ prisma: deps.prisma, env: process.env, warn: () => undefined })
  if (!sms) return () => undefined
  let running = false
  const timer = setInterval(() => {
    if (deps.abortSignal.aborted || running) return
    running = true
    void withSweepLock(deps.pool, 'sms-application-review-sweep', () => sweepSmsApplicationReviews(sms))
      .catch((error: unknown) => { console.error('[worker.sms-application-review-sweep] failed', error) })
      .finally(() => { running = false })
  }, SMS_APPLICATION_REVIEW_SWEEP_MS)
  timer.unref()
  return () => clearInterval(timer)
}

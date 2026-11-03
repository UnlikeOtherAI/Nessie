import type { PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { resolveCommsSmsRuntime, sweepSmsRoutingRecovery, sweepSmsInboundRecovery,
  sweepSmsInboxRecovery } from '@nessie/team-admin'

/** Routing propagation is retried without a browser; lost callbacks are caught up through the same receipts. */
export const startSmsNumberRecoverySweep = (deps: {
  prisma: PrismaClient; pool: SweepLockPool; abortSignal: AbortSignal
}): (() => void) => {
  const sms = resolveCommsSmsRuntime({ prisma: deps.prisma, env: process.env, warn: () => undefined })
  if (!sms) return () => undefined
  let running = false
  const tick = () => {
    if (deps.abortSignal.aborted || running) return
    running = true
    void withSweepLock(deps.pool, 'sms-number-recovery-sweep', async () => {
      const log = (id: string, error: unknown) => console.warn('[worker.sms-number-recovery] pending',
        { id, code: error && typeof error === 'object' && 'code' in error ? error.code : 'unavailable' })
      await sweepSmsRoutingRecovery(sms, { log })
      await sweepSmsInboundRecovery(sms, { log })
      await sweepSmsInboxRecovery(deps.prisma, { accountSid: sms.provider.config.accountSid, log })
    }).catch((error: unknown) => console.error('[worker.sms-number-recovery] failed',
      error instanceof Error ? error.name : 'unknown')).finally(() => { running = false })
  }
  const timer = setInterval(tick, 30_000)
  timer.unref()
  tick()
  return () => clearInterval(timer)
}

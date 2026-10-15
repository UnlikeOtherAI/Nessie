import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { sweepEmailProcessing, type EmailProcessingDeps } from './processing.js'
import { sweepSpamRetention } from './spam-retention.js'
import { sweepInboundRetention, sweepStuckSends } from './delivery-events.js'

/** Every replica runs the timer. Claims fence inference; the session lock bounds file cleanup. */
export const startAgentEmailSweeps = (deps: EmailProcessingDeps & {
  pool: SweepLockPool; abortSignal: AbortSignal;
}): void => {
  let inFlight = false
  let ticks = 0
  const timer = setInterval(() => {
    if (inFlight || deps.abortSignal.aborted) return
    inFlight = true
    void (async () => {
      await sweepEmailProcessing(deps)
      if (ticks++ % 20 === 0) {
        await withSweepLock(deps.pool, 'agent-email.retention', async () => {
          await sweepSpamRetention(deps)
          await sweepInboundRetention({ prisma: deps.prisma, transport: deps.transport,
            retentionDays: deps.config.inboundRetentionDays }, 50)
          await sweepStuckSends(deps.prisma)
        })
      }
    })().catch(() => console.warn('[agent-email.sweep] retry on next tick'))
      .finally(() => { inFlight = false })
  }, 15_000)
  timer.unref()
  deps.abortSignal.addEventListener('abort', () => clearInterval(timer), { once: true })
}

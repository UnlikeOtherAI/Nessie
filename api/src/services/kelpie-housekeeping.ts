import { Prisma, type PrismaClient } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { settleKelpieJobs, kelpieRunBlockedSql, type KelpieJobRecord, type KelpieTerminalHook } from '@nessie/runtime/kelpie'

/** One bounded, database-fenced recovery pass. Every API replica may run it. */
export const sweepKelpieGateway = async (prisma: PrismaClient, ring: EncryptionKeyRingInput,
  onTerminal: KelpieTerminalHook): Promise<void> => {
  const devices = await prisma.$queryRaw<Array<{ device_id: string }>>(Prisma.sql`
    SELECT DISTINCT j.device_id FROM kelpie_jobs j JOIN kelpie_devices d ON d.id = j.device_id
    JOIN runs r ON r.id = j.run_id WHERE j.state IN ('queued', 'accepted', 'progress')
      AND (j.cancel_requested_at IS NOT NULL OR j.deadline <= now() OR d.revoked_at IS NOT NULL
        OR d.lifecycle IN ('signed_out','paused')
        OR ${kelpieRunBlockedSql()}) LIMIT 32`)
  let failed = false
  for (const row of devices) {
    try { await settleKelpieJobs(prisma, ring, row.device_id, onTerminal) } catch { failed = true }
  }
  // Commit the attempt before invoking authority-dependent resume work. Denial,
  // rollback and a crashed API must all rotate behind waiters not attempted yet.
  const waiters = await prisma.$transaction(tx => tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH candidates AS (
      SELECT j.id FROM kelpie_jobs j
      JOIN runs r ON r.id = j.wait_run_id JOIN run_checkpoints c ON c.run_id = r.id
      WHERE j.state IN ('completed','failed','cancelled','expired') AND j.resumed_run_id IS NULL
        AND r.status = 'waiting_input' AND r.cancel_requested_at IS NULL
        AND c.reason = 'kelpie_result' AND c.consumed_by_run_id IS NULL
      ORDER BY j.last_recovery_attempt_at NULLS FIRST, j.finished_at, j.id
      LIMIT 32 FOR UPDATE OF j SKIP LOCKED
    ) UPDATE kelpie_jobs j SET last_recovery_attempt_at = clock_timestamp()
      FROM candidates WHERE j.id = candidates.id RETURNING j.id`), { timeout: 5_000 })
  for (const waiter of waiters) {
    try {
      const hook = onTerminal.prepare ? await onTerminal.prepare(waiter.id) : onTerminal
      await prisma.$transaction(async tx => {
        await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${waiter.id}`}, 0))`)
        const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT * FROM kelpie_jobs
          WHERE id = ${waiter.id}::uuid AND resumed_run_id IS NULL FOR UPDATE`)
        if (rows[0]) await hook(tx, rows[0])
      }, { timeout: 30_000 })
    } catch { failed = true }
  }
  if (failed) throw new Error('A Kelpie recovery record was unavailable.')
}
export const registerKelpieHousekeeping = (app: FastifyInstance, deps: {
  prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput;
}, onTerminal: KelpieTerminalHook): void => {
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void sweepKelpieGateway(deps.prisma, deps.encryptionKeyRing, onTerminal)
      .catch(() => app.log.warn('Kelpie housekeeping could not complete.'))
      .finally(() => { running = false })
  }, 10_000)
  timer.unref()
  app.addHook('onClose', async () => { clearInterval(timer) })
}

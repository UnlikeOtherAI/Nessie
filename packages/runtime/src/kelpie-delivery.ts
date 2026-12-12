import { Prisma, type PrismaClient } from '@prisma/client'
import { KelpieNativeFrameSchema, KELPIE_LIVENESS_MS, type KelpieEvent, type KelpieServerFrame } from '@nessie/schemas'
import { openKelpie, sealKelpie, kelpieNotFound, kelpieTerminal,
  type KelpieJobRecord, type KelpieTerminalHook } from './kelpie-records.js'
import type { EncryptionKeyRingInput } from './secret-crypto.js'
import { kelpieRunBlockedSql } from './kelpie-run-fence.js'

export type KelpieConnection = { deviceId: string; generation: string }
/** Any API instance may poll its socket's generation; the database is the authority. */
export const pollKelpieCommands = async (
  prisma: PrismaClient, ring: EncryptionKeyRingInput, connection: KelpieConnection,
): Promise<KelpieServerFrame[] | null> => prisma.$transaction(async tx => {
  const devices = await tx.$queryRaw<Array<{ lifecycle: string; model_ready: boolean; capabilities: string[] }>>(Prisma.sql`
    SELECT lifecycle, model_ready, capabilities FROM kelpie_devices WHERE id = ${connection.deviceId}::uuid
      AND generation = ${connection.generation}::uuid AND revoked_at IS NULL
      AND last_seen_at > now() - (${KELPIE_LIVENESS_MS} * interval '1 millisecond') FOR UPDATE`)
  if (!devices[0]) return null
  const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT j.* FROM kelpie_jobs j
    JOIN runs r ON r.id = j.run_id WHERE j.device_id = ${connection.deviceId}::uuid
      AND ((j.state IN ('cancelled','expired') AND j.cancel_acknowledged_at IS NULL)
        OR (j.state IN ('queued','accepted','progress') AND j.deadline > now()
          AND NOT ${kelpieRunBlockedSql()}
          AND (${devices[0].lifecycle === 'ready'} OR (j.operation = 'present' AND ${devices[0].lifecycle === 'standby'}))
          AND (j.operation <> 'extract' OR ${devices[0].model_ready})
          AND ((j.operation = 'control' AND 'browser.control.v1' = ANY(${devices[0].capabilities}::text[]))
            OR (j.operation = 'extract' AND 'page.extract' = ANY(${devices[0].capabilities}::text[]))
            OR (j.operation = 'present' AND 'browser.present.v1' = ANY(${devices[0].capabilities}::text[]))
            OR (j.operation NOT IN ('control','extract','present') AND 'browser.control' = ANY(${devices[0].capabilities}::text[])))))
      ORDER BY j.created_at LIMIT 32`)
  return rows.map(row => row.cancel_requested_at || kelpieTerminal(row.state)
    ? { type: 'cancel' as const, generation: connection.generation, jobId: row.id,
      attemptId: row.attempt_id, seq: row.command_seq + 1 }
    : { type: 'command' as const, generation: connection.generation, jobId: row.id,
      attemptId: row.attempt_id, seq: row.command_seq, deadline: row.deadline.toISOString(),
      operation: row.operation, tabId: row.tab_id, tabVersion: row.tab_version,
      input: openKelpie<Record<string, unknown>>(ring, row.input_ciphertext) })
})
export const recordKelpieEvent = async (
  prisma: PrismaClient, ring: EncryptionKeyRingInput, connection: KelpieConnection, input: KelpieEvent,
  onTerminal: KelpieTerminalHook,
): Promise<void> => {
  const event = KelpieNativeFrameSchema.parse(input)
  if (event.type !== 'event' || event.generation !== connection.generation) return kelpieNotFound()
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM kelpie_jobs
    WHERE id = ${event.jobId}::uuid AND device_id = ${connection.deviceId}::uuid
      AND attempt_id = ${event.attemptId}::uuid`)
  if (!candidates[0]) return kelpieNotFound()
  const terminalHook = onTerminal.prepare ? await onTerminal.prepare(event.jobId) : onTerminal
  await prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${event.jobId}`}, 0))`)
    // Revocation and admission lock the device before job rows. Keep that order
    // so a terminal receipt racing owner revocation cannot deadlock either.
    const device = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM kelpie_devices
      WHERE id = ${connection.deviceId}::uuid AND generation = ${connection.generation}::uuid
        AND revoked_at IS NULL FOR UPDATE`)
    if (!device.length) kelpieNotFound()
    const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT j.* FROM kelpie_jobs j
      WHERE j.id = ${event.jobId}::uuid
        AND j.device_id = ${connection.deviceId}::uuid AND j.attempt_id = ${event.attemptId}::uuid
        FOR UPDATE OF j`)
    const row = rows[0] ?? kelpieNotFound()
    if ((row.state === 'cancelled' || row.state === 'expired') && kelpieTerminal(event.state)) {
      await tx.$executeRaw(Prisma.sql`UPDATE kelpie_jobs SET cancel_acknowledged_at = now()
        WHERE id = ${row.id}::uuid`)
      return
    }
    if (kelpieTerminal(row.state)) return
    const terminal = kelpieTerminal(event.state)
    const expiredResult = sealKelpie(ring, {
      error: 'Kelpie work exceeded its deadline; page actions already performed may have had an external effect.',
    })
    const stoppedResult = sealKelpie(ring, {
      error: 'Kelpie work was stopped; page actions already performed may have had an external effect.',
    })
    // Decide from the database clock in the write itself, after acquiring the
    // row lock. Native clock drift and a delayed sweep cannot extend a job.
    const next = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`
      WITH receipt AS (SELECT clock_timestamp() AS at), outcome AS (
        SELECT j.id, receipt.at, CASE WHEN j.deadline <= receipt.at THEN 'expired'
          WHEN j.cancel_requested_at IS NOT NULL THEN 'cancelled' ELSE ${event.state} END AS state
        FROM kelpie_jobs j CROSS JOIN receipt WHERE j.id = ${row.id}::uuid
      ) UPDATE kelpie_jobs j SET state = outcome.state, event_seq = GREATEST(j.event_seq, ${event.seq}),
        result_ciphertext = CASE WHEN outcome.state = 'expired' THEN ${expiredResult}
          WHEN j.cancel_requested_at IS NOT NULL THEN ${stoppedResult}
          ELSE ${sealKelpie(ring, { output: event.output, error: event.error })} END,
        finished_at = CASE WHEN outcome.state IN ('completed','failed','cancelled','expired')
          THEN outcome.at ELSE NULL END,
        cancel_requested_at = CASE WHEN outcome.state IN ('cancelled','expired')
          THEN COALESCE(j.cancel_requested_at, outcome.at) ELSE j.cancel_requested_at END,
        cancel_acknowledged_at = CASE WHEN outcome.state IN ('cancelled','expired') AND ${terminal}
          THEN outcome.at ELSE j.cancel_acknowledged_at END
      FROM outcome WHERE j.id = outcome.id AND (j.deadline <= outcome.at OR j.cancel_requested_at IS NOT NULL
        OR (${event.seq} > j.event_seq AND NOT (${event.state === 'accepted'} AND j.state = 'progress')))
      RETURNING j.*`)
    if (next[0]?.wait_run_id && kelpieTerminal(next[0].state)) await terminalHook(tx, next[0])
  }, { timeout: 30_000 })
}
/** Durable expiry/revocation/cancel sweep is safe on every socket's API instance. */
export const settleKelpieJobs = async (
  prisma: PrismaClient, ring: EncryptionKeyRingInput, deviceId: string, onTerminal: KelpieTerminalHook,
): Promise<void> => {
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT j.id FROM kelpie_jobs j
    JOIN kelpie_devices d ON d.id = j.device_id JOIN runs r ON r.id = j.run_id
    WHERE j.device_id = ${deviceId}::uuid AND j.state IN ('queued', 'accepted', 'progress')
      AND (j.cancel_requested_at IS NOT NULL OR j.deadline <= now() OR d.revoked_at IS NOT NULL
        OR d.lifecycle IN ('signed_out','paused')
        OR ${kelpieRunBlockedSql()}) LIMIT 32`)
  for (const candidate of candidates) {
    const terminalHook = onTerminal.prepare ? await onTerminal.prepare(candidate.id) : onTerminal
    await prisma.$transaction(async tx => {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${candidate.id}`}, 0))`)
      const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`UPDATE kelpie_jobs j
        SET state = CASE WHEN j.deadline <= now() THEN 'expired' ELSE 'cancelled' END, finished_at = now(),
          cancel_requested_at = COALESCE(j.cancel_requested_at, now()), result_ciphertext = ${sealKelpie(ring, {
            error: 'Kelpie job ended before a verified result was received; an external effect may be unknown.',
          })} FROM kelpie_devices d, runs r WHERE j.id = ${candidate.id}::uuid AND d.id = j.device_id AND r.id = j.run_id
          AND j.state IN ('queued', 'accepted', 'progress') AND (j.cancel_requested_at IS NOT NULL
            OR j.deadline <= now() OR d.revoked_at IS NOT NULL
            OR d.lifecycle IN ('signed_out','paused') OR ${kelpieRunBlockedSql()})
        RETURNING j.*`)
      if (rows[0]?.wait_run_id) await terminalHook(tx, rows[0])
    }, { timeout: 30_000 })
  }
}

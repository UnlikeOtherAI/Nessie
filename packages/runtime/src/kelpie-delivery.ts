import { Prisma, type PrismaClient } from '@prisma/client'
import { KelpieNativeFrameSchema, KELPIE_LIVENESS_MS, type KelpieEvent, type KelpieServerFrame } from '@nessie/schemas'
import { openKelpie, sealKelpie, kelpieNotFound, kelpieTerminal,
  type KelpieJobRecord, type KelpieTerminalHook } from './kelpie-records.js'
import type { EncryptionKeyRingInput } from './secret-crypto.js'

export type KelpieConnection = { deviceId: string; generation: string }
/** Any API instance may poll its socket's generation; the database is the authority. */
export const pollKelpieCommands = async (
  prisma: PrismaClient, ring: EncryptionKeyRingInput, connection: KelpieConnection,
): Promise<KelpieServerFrame[] | null> => prisma.$transaction(async tx => {
  const devices = await tx.$queryRaw<Array<{ lifecycle: string; model_ready: boolean }>>(Prisma.sql`
    SELECT lifecycle, model_ready FROM kelpie_devices WHERE id = ${connection.deviceId}::uuid
      AND generation = ${connection.generation}::uuid AND revoked_at IS NULL
      AND last_seen_at > now() - (${KELPIE_LIVENESS_MS} * interval '1 millisecond') FOR UPDATE`)
  if (!devices[0]) return null
  if (devices[0].lifecycle !== 'ready') return []
  const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT j.* FROM kelpie_jobs j
    JOIN runs r ON r.id = j.run_id WHERE j.device_id = ${connection.deviceId}::uuid
      AND j.state IN ('queued', 'accepted', 'progress') AND j.deadline > now()
      AND r.cancel_requested_at IS NULL AND r.status IN ('running', 'pending', 'waiting_input')
      AND (j.operation <> 'extract' OR ${devices[0].model_ready}) ORDER BY j.created_at LIMIT 32`)
  return rows.map(row => row.cancel_requested_at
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
  if (event.type !== 'event' || event.generation !== connection.generation) kelpieNotFound()
  await prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${event.jobId}`}, 0))`)
    const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT j.* FROM kelpie_jobs j
      JOIN kelpie_devices d ON d.id = j.device_id WHERE j.id = ${event.jobId}::uuid
        AND j.device_id = ${connection.deviceId}::uuid AND j.attempt_id = ${event.attemptId}::uuid
        AND d.generation = ${connection.generation}::uuid AND d.revoked_at IS NULL FOR UPDATE OF j, d`)
    const row = rows[0]
    if (!row) kelpieNotFound()
    if (event.seq <= row.event_seq || kelpieTerminal(row.state)) return
    if (event.state === 'accepted' && row.state === 'progress') return
    const terminal = kelpieTerminal(event.state)
    const next = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`UPDATE kelpie_jobs
      SET state = ${event.state}, event_seq = ${event.seq},
        result_ciphertext = ${sealKelpie(ring, { output: event.output, error: event.error })},
        finished_at = CASE WHEN ${terminal} THEN now() ELSE NULL END WHERE id = ${row.id}::uuid RETURNING *`)
    if (terminal && next[0]!.waiter_registered_at) await onTerminal(tx, next[0]!)
  })
}
/** Durable expiry/revocation/cancel sweep is safe on every socket's API instance. */
export const settleKelpieJobs = async (
  prisma: PrismaClient, ring: EncryptionKeyRingInput, deviceId: string, onTerminal: KelpieTerminalHook,
): Promise<void> => {
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT j.id FROM kelpie_jobs j
    JOIN kelpie_devices d ON d.id = j.device_id JOIN runs r ON r.id = j.run_id
    WHERE j.device_id = ${deviceId}::uuid AND j.state IN ('queued', 'accepted', 'progress')
      AND (j.deadline <= now() OR d.revoked_at IS NOT NULL OR d.lifecycle = 'signed_out'
        OR r.cancel_requested_at IS NOT NULL OR r.status IN ('cancelled', 'failed', 'completed')) LIMIT 32`)
  for (const candidate of candidates) await prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${candidate.id}`}, 0))`)
    const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`UPDATE kelpie_jobs j
      SET state = CASE WHEN j.deadline <= now() THEN 'expired' ELSE 'cancelled' END, finished_at = now(),
        cancel_requested_at = COALESCE(cancel_requested_at, now()), result_ciphertext = ${sealKelpie(ring, {
          error: 'Kelpie job ended before a verified result was received; an external effect may be unknown.',
        })} FROM kelpie_devices d, runs r WHERE j.id = ${candidate.id}::uuid AND d.id = j.device_id AND r.id = j.run_id
        AND j.state IN ('queued', 'accepted', 'progress') AND (j.deadline <= now() OR d.revoked_at IS NOT NULL
          OR d.lifecycle = 'signed_out' OR r.cancel_requested_at IS NOT NULL OR r.status IN ('cancelled', 'failed', 'completed'))
      RETURNING j.*`)
    if (rows[0]?.waiter_registered_at) await onTerminal(tx, rows[0])
  })
}

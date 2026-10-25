import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob, linkedRunJobLiveSql } from '@nessie/db'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

const RECOVERY_PREFIX = 'run-core-source-recovery:'

/**
 * Older releases loaded instructions outside the execution failure boundary.
 * Their dead setup jobs left pending runs with no executor and no dispatch.
 * Give each exact original request one normal readmission after the repair;
 * preserve its dead job, authority, lane and source snapshots as evidence.
 */
export const recoverUnstartedCoreRuns = async (prisma: PrismaClient, limit = 20): Promise<number> => {
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT r.id::text AS id FROM runs r
    WHERE r.status = 'pending' AND r.started_at IS NULL AND r.executor_token IS NULL
      AND r.core_documents_admitted_at IS NULL AND r.cancel_requested_at IS NULL
      AND NOT ${linkedRunJobLiveSql('r')}
      AND EXISTS (SELECT 1 FROM queue_jobs q WHERE q.run_id = r.id
        AND q.topic = 'run.execute' AND q.status = 'dead'
        AND q.error_message = 'Markdown attachment bytes not found')
      AND NOT EXISTS (SELECT 1 FROM queue_jobs recovery
        WHERE recovery.idempotency_key = ${RECOVERY_PREFIX} || r.id::text)
    ORDER BY r.created_at, r.id LIMIT ${limit}
  `)
  let recovered = 0
  for (const candidate of candidates) {
    const inserted = await prisma.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM runs WHERE id = ${candidate.id}::uuid FOR NO KEY UPDATE`)
      const [job] = await tx.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`
        SELECT q.payload FROM runs r JOIN queue_jobs q ON q.run_id = r.id
        WHERE r.id = ${candidate.id}::uuid AND r.status = 'pending'
          AND r.started_at IS NULL AND r.executor_token IS NULL
          AND r.core_documents_admitted_at IS NULL AND r.cancel_requested_at IS NULL
          AND NOT ${linkedRunJobLiveSql('r')}
          AND q.topic = 'run.execute' AND q.status = 'dead'
          AND q.error_message = 'Markdown attachment bytes not found'
        ORDER BY q.enqueued_at DESC, q.id DESC LIMIT 1
      `)
      if (!job) return false
      const payload = RunExecuteJobPayloadSchema.safeParse(job.payload)
      if (!payload.success || payload.data.runId !== candidate.id) return false
      return enqueueQueueJob(tx, { topic: 'run.execute', payload: payload.data,
        idempotencyKey: `${RECOVERY_PREFIX}${candidate.id}` })
    })
    if (inserted) recovered++
  }
  return recovered
}

export const startCoreInstructionRecoverySweep = (deps: {
  prisma: PrismaClient; abortSignal: AbortSignal
}): (() => void) => {
  let inFlight = false
  const tick = async () => {
    if (inFlight || deps.abortSignal.aborted) return
    inFlight = true
    try { await recoverUnstartedCoreRuns(deps.prisma) }
    catch (error) { console.error('[worker.core-source-recovery] failed', error) }
    finally { inFlight = false }
  }
  const timer = setInterval(() => { void tick() }, 60_000)
  void tick()
  return () => clearInterval(timer)
}

import { Prisma, type PrismaClient } from '@prisma/client'
import { assertRunAdmission, enqueueQueueJob, IndependentRunAdmissionError, RunAuthorityOriginError, runOrphanedSql, validateRunExecutionOrigin } from '@nessie/db'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

const RECOVERY_PREFIX = 'run-core-source-recovery:'

// Canonical pages cannot normally be archived. Retained legacy archives and
// deletions require an explicit human repair before this one-shot is consumed.
const coreHomeAvailable = Prisma.sql`NOT EXISTS (
  SELECT 1 FROM agents source_agent
  JOIN agent_core_documents core ON core.agent_id = COALESCE(source_agent.parent_agent_id, source_agent.id)
  JOIN knowledge_pages page ON page.id = core.page_id
  JOIN knowledge_spaces home ON home.id = page.space_id
  WHERE source_agent.id = r.agent_id
    AND (page.status = 'archived' OR page.deleted_at IS NOT NULL OR home.deleted_at IS NOT NULL))`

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
      AND ${runOrphanedSql('r')}
      AND ${coreHomeAvailable}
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
          AND ${runOrphanedSql('r')}
          AND ${coreHomeAvailable}
          AND q.topic = 'run.execute' AND q.status = 'dead'
          AND q.error_message = 'Markdown attachment bytes not found'
        ORDER BY q.enqueued_at DESC, q.id DESC LIMIT 1
      `)
      if (!job) return false
      const payload = RunExecuteJobPayloadSchema.safeParse(job.payload)
      if (!payload.success || payload.data.runId !== candidate.id) return false
      let actorContext
      try {
        actorContext = await validateRunExecutionOrigin(tx, candidate.id, payload.data.actorContext, payload.data)
      } catch (error) {
        // One invalid retained source cannot prevent other exact requests from recovering.
        if (error instanceof RunAuthorityOriginError) return false
        throw error
      }
      try {
        await assertRunAdmission(tx, { ...payload.data, actorContext })
      } catch (error) {
        if (error instanceof IndependentRunAdmissionError) return false
        throw error
      }
      // Keep the original admitted cap and immutable physical origin; this is
      // the same run, so no current agent default or fresh payer is admitted.
      return enqueueQueueJob(tx, { topic: 'run.execute', payload: { ...payload.data, actorContext },
        idempotencyKey: `${RECOVERY_PREFIX}${candidate.id}` })
    })
    if (inserted) recovered++
  }
  return recovered
}

import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob, notifyQueueTopic } from '@nessie/db'
import { WorkflowRunExecuteJobPayloadSchema } from '@nessie/schemas'
import { loadWorkflowExecutionActorContext } from './workflow-execution-context.js'
import { releaseNextQueuedWorkflowRun, withWorkflowOverlapLock, WORKFLOW_OVERLAP_SKIP_REASON } from './workflow-concurrency.js'

/** Recover a release interrupted after terminalization, preserving the queued starter. */
export const sweepQueuedWorkflowRuns = async (prisma: PrismaClient): Promise<void> => {
  // Revisit only structurally invalid or mismatched historical jobs; a valid
  // dead job retains its real failure semantics. The database selects only
  // repair candidates so valid older jobs cannot starve them.
  const broken = await prisma.$queryRaw<Array<{ id: string; payload: unknown; status: string }>>`
    SELECT q.id, q.payload, q.status FROM queue_jobs q
    JOIN workflow_runs r ON r.id::text = q.payload->>'workflowRunId'
    WHERE q.topic = 'workflow.run.execute' AND q.status IN ('dead', 'pending')
      AND r.status IN ('pending', 'running')
      AND (q.payload->'actorContext'->'actor'->>'actorId' IS DISTINCT FROM r.started_by_actor_id
        OR q.payload->'actorContext'->'actor'->>'actorType' IS DISTINCT FROM r.started_by_actor_type
        OR q.payload->'actorContext'->'tenant'->>'organizationId' IS DISTINCT FROM r.organization_id::text
        OR q.payload->'actorContext'->'actionContext'->>'requestId' IS NULL)
    ORDER BY q.enqueued_at, q.id LIMIT 100
  `
  for (const job of broken) {
    const payload = job.payload as { workflowRunId?: unknown; actorContext?: unknown }
    if (typeof payload.workflowRunId !== 'string') continue
    const run = await prisma.workflowRun.findFirst({
      where: { id: payload.workflowRunId, status: { in: ['pending', 'running'] } },
      select: { id: true, organizationId: true, startedByActorId: true, startedByActorType: true },
    })
    if (!run) continue
    const parsed = WorkflowRunExecuteJobPayloadSchema.safeParse(payload)
    if (parsed.success && parsed.data.actorContext.actor.actorId === run.startedByActorId
      && parsed.data.actorContext.actor.actorType === run.startedByActorType
      && parsed.data.actorContext.tenant.organizationId === run.organizationId) continue
    try {
      const actorContext = await loadWorkflowExecutionActorContext(prisma, run.id)
      await prisma.$transaction(async (tx) => {
        const claimed = await tx.queueJob.updateMany({ where: { id: job.id, status: job.status },
          data: { payload: { actorContext, workflowRunId: run.id }, status: 'pending', attempt: 0,
            lockedUntil: null, completedAt: null, errorMessage: null } })
        if (claimed.count) await notifyQueueTopic(tx, 'workflow.run.execute')
      })
    } catch {
      // No historical proof is an actionable authority gap, not a licence to
      // change the actor. Rotate this candidate so it cannot starve others.
      await prisma.queueJob.updateMany({ where: { id: job.id, status: job.status },
        data: { enqueuedAt: new Date() } })
    }
  }
  const candidates = await prisma.workflowRun.findMany({
    where: { status: 'pending', startedAt: null,
      summary: { startsWith: `${WORKFLOW_OVERLAP_SKIP_REASON}:` } },
    distinct: ['installationId'], orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: 50, select: { installationId: true },
  })
  for (const candidate of candidates) {
    try {
      await withWorkflowOverlapLock(prisma, candidate.installationId, async (tx) => {
        const next = await releaseNextQueuedWorkflowRun(tx, candidate.installationId)
        if (!next) return
        await enqueueQueueJob(tx, {
          idempotencyKey: `workflow-run:start:${next.id}`,
          payload: { actorContext: next.actorContext, workflowRunId: next.id },
          topic: 'workflow.run.execute',
        })
      })
    } catch {
      // Rotate an unrecoverable authority record behind other installations;
      // keep it pending, intact and visibly queued rather than lending identity.
      await prisma.workflowRun.updateMany({ where: { installationId: candidate.installationId,
        status: 'pending', summary: { startsWith: `${WORKFLOW_OVERLAP_SKIP_REASON}:` } },
      data: { updatedAt: new Date() } })
      console.error('[workflow-overlap] queued execution authority unavailable', candidate.installationId)
    }
  }
}

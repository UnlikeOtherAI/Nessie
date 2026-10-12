import { Prisma, type PrismaClient } from '@prisma/client'

import { failDelegationSetup } from '../delegation/admission.js'
import { drainPendingThreadMessagesBestEffort } from '../thread-serialization.js'

/** What the run's task records; the cause stays in the queue job, never in a person's view. */
const NEVER_LOADED_REASON = 'The run could not be prepared and was stopped before it started.'

/**
 * A run whose job died before its context loaded never reaches the failure
 * path, which needs that context. Left `pending` it counts as in flight for its
 * (agent, thread), so every later message there was parked behind a run that
 * would never execute: a person wrote, the agent showed online and nothing
 * answered. This settles it as failed and releases what was parked as one
 * follow-up run. Only a still-`pending` row is touched, so a run another
 * executor has claimed is never rewritten.
 */
export const failRunThatNeverLoaded = async (prisma: PrismaClient, runId: string): Promise<boolean> => {
  const run = await prisma.run.findUnique({
    where: { id: runId },
    select: { agentId: true, delegationRootRunId: true, principalUserId: true, status: true, threadId: true },
  })
  if (!run || run.status !== 'pending') return false
  if (run.delegationRootRunId) {
    await failDelegationSetup(prisma, runId)
    return true
  }
  const settled = await prisma.$transaction(async (tx) => {
    const updated = await tx.run.updateMany({
      where: { id: runId, status: 'pending' }, data: { status: 'failed', finishedAt: new Date() },
    })
    if (updated.count !== 1) return false
    const tasks = await tx.task.findMany({ where: { runId }, select: { id: true } })
    await tx.task.updateMany({ where: { runId, status: 'inbox' }, data: { status: 'failed' } })
    await tx.taskEvent.createMany({ data: tasks.map((task) => ({
      eventType: 'run.failed', payload: { message: NEVER_LOADED_REASON }, taskId: task.id,
    })) })
    return true
  })
  if (!settled) return false
  if (run.threadId) {
    await drainPendingThreadMessagesBestEffort(prisma, {
      agentId: run.agentId,
      ...(run.principalUserId ? { principalUserId: run.principalUserId } : {}),
      threadId: run.threadId,
    })
  }
  return true
}

/**
 * The backstop for runs stranded before this existed, or whose last attempt
 * died without reaching the handler (a lost lock expired to `dead`): a run
 * still `pending` whose `run.execute` job is dead and which has no live job.
 * Driven from the last week of dead jobs (the status/enqueued_at index), joined
 * to runs by primary key, so its cost stays flat however large runs grows.
 */
export const sweepRunsWithDeadJobs = async (prisma: PrismaClient, input: { limit?: number } = {}): Promise<number> => {
  const rows = await prisma.$queryRaw<{ runId: string }[]>(Prisma.sql`
    SELECT r.id::text AS "runId"
    FROM queue_jobs j
    JOIN runs r ON r.id = CASE
      WHEN j.payload->>'runId' ~ '^[0-9a-fA-F-]{36}$' THEN (j.payload->>'runId')::uuid
    END
    WHERE j.status = 'dead' AND j.enqueued_at > now() - interval '7 days'
      AND j.topic = 'run.execute' AND r.status = 'pending'
      AND NOT EXISTS (
        SELECT 1 FROM queue_jobs live
        WHERE live.topic = 'run.execute' AND live.status IN ('pending', 'processing')
          AND live.payload->>'runId' = j.payload->>'runId'
      )
    LIMIT ${input.limit ?? 20}
  `)
  let settled = 0
  for (const row of rows) if (await failRunThatNeverLoaded(prisma, row.runId)) settled += 1
  return settled
}

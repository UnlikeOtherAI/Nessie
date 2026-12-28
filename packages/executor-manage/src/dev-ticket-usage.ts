import { Prisma, type PrismaClient } from '@prisma/client'
import {
  T3_THREAD_USAGE_THREADS_MAX, DevTicketUsageSchema, type DevSessionRole, type DevTicketUsage, type T3RunUsage,
  type T3ThreadUsageReport, type T3ThreadUsageRequest,
} from '@nessie/schemas'
import { verifiedDevEnvironmentMachine } from './dev-environment-machine.js'

type Db = Prisma.TransactionClient | PrismaClient

/** Lists a ticket's T3 thread for usage. A repeated launch names the same thread, adds nothing and returns false. */
export const trackDevUsageThread = async (db: Db, thread: {
  organizationId: string; teamId: string; projectId: string; taskId: string; environmentId: string
  threadId: string; role: DevSessionRole
}) => (await db.devUsageThread.createMany({ data: thread, skipDuplicates: true })).count > 0

const recordRun = (tx: Prisma.TransactionClient, thread: { id: string; taskId: string }, run: T3RunUsage, at: Date) =>
  // The key counts a run once however often it is read. A later, thinner read of a
  // run T3 has already accounted for in full does not replace what is known.
  tx.$queryRaw<Array<{ added: boolean }>>`
    INSERT INTO dev_run_usage AS kept (task_id, run_id, usage_thread_id, ordinal, status, attempts, models, effort,
      coverage, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, other_input_tokens,
      other_output_tokens, started_at, completed_at, observed_at)
    VALUES (${thread.taskId}::uuid, ${run.runId}, ${thread.id}::uuid, ${run.ordinal}, ${run.status}, ${run.attempts},
      ${run.models}::text[], ${run.effort}, ${run.coverage}, ${run.inputTokens}::bigint, ${run.cacheReadTokens}::bigint,
      ${run.cacheWriteTokens}::bigint, ${run.outputTokens}::bigint, ${run.otherInputTokens}::bigint,
      ${run.otherOutputTokens}::bigint, ${run.startedAt === null ? null : new Date(run.startedAt)},
      ${run.completedAt === null ? null : new Date(run.completedAt)}, ${at})
    ON CONFLICT (task_id, run_id) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
      models = excluded.models, effort = excluded.effort, coverage = excluded.coverage,
      input_tokens = excluded.input_tokens, cache_read_tokens = excluded.cache_read_tokens,
      cache_write_tokens = excluded.cache_write_tokens, output_tokens = excluded.output_tokens,
      other_input_tokens = excluded.other_input_tokens, other_output_tokens = excluded.other_output_tokens,
      started_at = excluded.started_at, completed_at = excluded.completed_at, observed_at = excluded.observed_at
    WHERE kept.usage_thread_id = excluded.usage_thread_id AND excluded.observed_at > kept.observed_at
      AND (kept.coverage <> 'complete' OR excluded.coverage = 'complete')
    RETURNING (xmax = 0) AS added`

/**
 * Called under the lock of a verified heartbeat. Records what the computer
 * answered about the ticket threads that run on it, then names the ones to read
 * next: every five minutes while a thread is active, once a day after that.
 */
export const exchangeDevUsage = async (tx: Prisma.TransactionClient, executorId: string,
  report: T3ThreadUsageReport | undefined, observedAt: Date, now: Date): Promise<T3ThreadUsageRequest | undefined> => {
  const environments = (await tx.devEnvironment.findMany({ where: { machineId: executorId }, orderBy: { id: 'asc' } }))
    .flatMap(({ instanceId, remoteEnvironmentId, ...row }) =>
      instanceId && remoteEnvironmentId ? [{ ...row, instanceId, remoteEnvironmentId }] : [])
  if (!environments.length) return undefined
  // The registration names this computer; its current signed T3 address must still prove it.
  const proven = (row: (typeof environments)[number]) =>
    verifiedDevEnvironmentMachine(tx, row, row.instanceId, executorId, now)
  if (report) {
    for (const environment of environments.filter(row => row.remoteEnvironmentId === report.environmentId)) {
      if (!await proven(environment)) continue
      for (const { threadId, runs } of report.threads) {
        const thread = await tx.devUsageThread.findFirst({ select: { id: true, taskId: true },
          where: { environmentId: environment.id, threadId, requestedAt: { not: null } } })
        if (!thread) continue
        let added = false
        for (const run of runs) added = (await recordRun(tx, thread, run, observedAt))[0]?.added || added
        await tx.devUsageThread.update({ where: { id: thread.id },
          data: { observedAt, ...(added ? { changedAt: observedAt } : {}) } })
      }
    }
  }
  const within = Prisma.join(environments.map(row => Prisma.sql`${row.id}::uuid`))
  await tx.$executeRaw`
    INSERT INTO dev_usage_threads (organization_id, team_id, project_id, task_id, environment_id, thread_id, role)
    SELECT link.organization_id, link.team_id, link.project_id, link.task_id, link.environment_id, link.thread_id, link.role
    FROM dev_thread_links link JOIN tasks ON tasks.id = link.task_id
    WHERE link.environment_id IN (${within}) AND link.thread_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dev_usage_threads seen
        WHERE seen.environment_id = link.environment_id AND seen.thread_id = link.thread_id)
    ON CONFLICT DO NOTHING`
  const due = await tx.$queryRaw<Array<{ id: string; environmentId: string; threadId: string }>>`
    SELECT thread.id, thread.environment_id AS "environmentId", thread.thread_id AS "threadId"
    FROM dev_usage_threads thread LEFT JOIN dev_thread_links link
      ON link.environment_id = thread.environment_id AND link.thread_id = thread.thread_id
    WHERE thread.environment_id IN (${within}) AND (thread.requested_at IS NULL OR thread.requested_at < CASE
      WHEN greatest(thread.changed_at, link.updated_at) > ${new Date(+now - 86_400_000)}
      THEN ${new Date(+now - 300_000)}::timestamp ELSE ${new Date(+now - 86_400_000)}::timestamp END)
    ORDER BY thread.requested_at NULLS FIRST, thread.id LIMIT 40`
  for (const environment of environments) {
    const threads = due.filter(row => row.environmentId === environment.id).slice(0, T3_THREAD_USAGE_THREADS_MAX)
    if (!threads.length || !await proven(environment)) continue
    const ids = threads.map(row => row.id)
    await tx.devUsageThread.updateMany({ where: { id: { in: ids } }, data: { requestedAt: now } })
    return { environmentId: environment.remoteEnvironmentId, threadIds: threads.map(row => row.threadId) }
  }
  return undefined
}

const plus = (values: Array<bigint | null>) => {
  const known = values.filter(value => value !== null)
  return known.length ? Number(known.reduce((sum, value) => sum + value, 0n)) : null
}

/** What one ticket's T3 threads used. The caller has already checked that the ticket may be read. */
export const readDevTicketUsage = async (db: Db, ticket: {
  organizationId: string; teamId: string; projectId: string; taskId: string
}): Promise<DevTicketUsage> => {
  const threads = await db.devUsageThread.findMany({ where: ticket,
    select: { role: true, runs: { orderBy: { ordinal: 'asc' } } } })
  const groups = new Map<string, Array<(typeof threads)[number]['runs'][number] & { role: string }>>()
  let missingRuns = 0
  for (const { role, runs } of threads) {
    missingRuns += Math.max(0, (runs.at(-1)?.ordinal ?? 0) - runs.length)
    for (const run of runs) {
      // It never reached a model, so it says nothing about what the work costs.
      if (run.coverage === 'not_started') continue
      const key = JSON.stringify([role, run.models, run.effort])
      groups.set(key, [...groups.get(key) ?? [], { ...run, role }])
    }
  }
  const rows = [...groups.values()].map(runs => {
    const reported = runs.filter(run => run.coverage !== 'unavailable')
    // A cache counter some of the runs lack would read as a smaller share of the input than it was.
    const cache = (read: (run: (typeof runs)[number]) => bigint | null) =>
      reported.some(run => read(run) === null) ? null : plus(reported.map(read))
    return {
      role: runs[0]!.role, models: runs[0]!.models, effort: runs[0]!.effort, runs: runs.length,
      failedRuns: runs.filter(run => run.status === 'failed').length,
      restarts: runs.reduce((sum, run) => sum + Math.max(0, run.attempts - 1), 0),
      incompleteRuns: runs.filter(run => run.coverage !== 'complete'
        || run.inputTokens === null || run.outputTokens === null).length,
      inputTokens: plus(reported.flatMap(run => [run.inputTokens, run.otherInputTokens])),
      cacheReadTokens: cache(run => run.cacheReadTokens), cacheWriteTokens: cache(run => run.cacheWriteTokens),
      outputTokens: plus(reported.flatMap(run => [run.outputTokens, run.otherOutputTokens])),
      subagentInputTokens: plus(reported.map(run => run.otherInputTokens)),
      subagentOutputTokens: plus(reported.map(run => run.otherOutputTokens)),
    }
  }).sort((a, b) => (b.inputTokens ?? -1) - (a.inputTokens ?? -1)).slice(0, 50)
  return DevTicketUsageSchema.parse({ rows, missingRuns })
}

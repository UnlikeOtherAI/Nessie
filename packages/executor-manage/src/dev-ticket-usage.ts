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

const MAX_USAGE_THREADS_PER_TICKET = 200
// One Computer reads up to four threads serially, then disposes its local session.
// Release the slot even if a connection drops or every read in the batch fails.
// Allow for runtime checks, HTTP reads, local authentication and the next heartbeat.
const USAGE_BATCH_LEASE_MS = 240_000

const cleanProvider = (value: string | null | undefined) => {
  const trimmed = typeof value === 'string' ? value.trim().slice(0, 64) : ''
  return trimmed || null
}

const recordRun = (tx: Prisma.TransactionClient, thread: { id: string; taskId: string }, run: T3RunUsage, at: Date) => {
  const provider = cleanProvider(run.provider)
  // The key counts a run once however often it is read. A later, thinner read of a
  // run T3 has already accounted for in full does not replace what is known.
  return tx.$queryRaw<Array<{ added: boolean }>>`
    INSERT INTO dev_run_usage AS kept (task_id, run_id, usage_thread_id, ordinal, status, attempts, provider, models,
      effort, coverage, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, other_input_tokens,
      other_output_tokens, started_at, completed_at, observed_at)
    VALUES (${thread.taskId}::uuid, ${run.runId}, ${thread.id}::uuid, ${run.ordinal}, ${run.status}, ${run.attempts},
      ${provider}, ${run.models}::text[], ${run.effort}, ${run.coverage}, ${run.inputTokens}::bigint,
      ${run.cacheReadTokens}::bigint, ${run.cacheWriteTokens}::bigint, ${run.outputTokens}::bigint,
      ${run.otherInputTokens}::bigint, ${run.otherOutputTokens}::bigint,
      ${run.startedAt === null ? null : new Date(run.startedAt)},
      ${run.completedAt === null ? null : new Date(run.completedAt)}, ${at})
    ON CONFLICT (task_id, run_id) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
      provider = COALESCE(excluded.provider, kept.provider), models = excluded.models, effort = excluded.effort,
      coverage = excluded.coverage, input_tokens = excluded.input_tokens, cache_read_tokens = excluded.cache_read_tokens,
      cache_write_tokens = excluded.cache_write_tokens, output_tokens = excluded.output_tokens,
      other_input_tokens = excluded.other_input_tokens, other_output_tokens = excluded.other_output_tokens,
      started_at = excluded.started_at, completed_at = excluded.completed_at, observed_at = excluded.observed_at
    WHERE kept.usage_thread_id = excluded.usage_thread_id AND excluded.observed_at > kept.observed_at
      AND (kept.coverage <> 'complete' OR excluded.coverage = 'complete')
      AND (kept.coverage <> 'partial' OR excluded.coverage = 'complete'
        OR (excluded.coverage = 'partial' AND excluded.attempts >= kept.attempts))
    RETURNING (xmax = 0) AS added`
}

async function trackDiscoveredChildren(
  tx: Prisma.TransactionClient,
  parent: { organizationId: string; teamId: string; projectId: string; taskId: string; environmentId: string },
  children: ReadonlyArray<{ threadId: string; environmentId?: string }>,
) {
  if (!children.length) return
  // Serialize per ticket so concurrent computer heartbeats cannot overshoot the 200-thread cap.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'dev_usage_threads:' + parent.taskId}))`
  const existing = await tx.devUsageThread.findMany({
    where: { taskId: parent.taskId },
    select: { environmentId: true, threadId: true },
  })
  let remaining = MAX_USAGE_THREADS_PER_TICKET - existing.length
  if (remaining <= 0) return
  const known = new Set(existing.map(row => `${row.environmentId}\0${row.threadId}`))
  const remoteEnvIds = [...new Set(children.flatMap(child => child.environmentId ? [child.environmentId] : []))]
  const remoteByKey = new Map<string, string>()
  if (remoteEnvIds.length) {
    // Only attach remote children to polled environments in the same org and team.
    const matches = await tx.devEnvironment.findMany({
      where: {
        organizationId: parent.organizationId, teamId: parent.teamId,
        remoteEnvironmentId: { in: remoteEnvIds },
        instanceId: { not: null }, machineId: { not: null },
      },
      select: { id: true, remoteEnvironmentId: true },
      orderBy: { id: 'asc' },
    })
    for (const row of matches) {
      if (row.remoteEnvironmentId && !remoteByKey.has(row.remoteEnvironmentId)) {
        remoteByKey.set(row.remoteEnvironmentId, row.id)
      }
    }
  }
  const toInsert: Array<{
    organizationId: string; teamId: string; projectId: string; taskId: string
    environmentId: string; threadId: string; role: DevSessionRole
  }> = []
  for (const child of children) {
    if (remaining <= 0) break
    const targetEnvironmentId = child.environmentId ? remoteByKey.get(child.environmentId) : parent.environmentId
    if (!targetEnvironmentId) continue
    const key = `${targetEnvironmentId}\0${child.threadId}`
    if (known.has(key)) continue
    known.add(key)
    toInsert.push({
      organizationId: parent.organizationId, teamId: parent.teamId, projectId: parent.projectId,
      taskId: parent.taskId, environmentId: targetEnvironmentId, threadId: child.threadId, role: 'helper',
    })
    remaining -= 1
  }
  if (toInsert.length) {
    await tx.devUsageThread.createMany({ data: toInsert, skipDuplicates: true })
  }
}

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
  let received = false
  if (report) {
    for (const environment of environments.filter(row => row.remoteEnvironmentId === report.environmentId)) {
      if (!await proven(environment)) continue
      const matched: Array<{
        thread: {
          id: string; organizationId: string; teamId: string; projectId: string; taskId: string; environmentId: string
        }
        runs: T3RunUsage[]
        childThreads: T3ThreadUsageReport['threads'][number]['childThreads']
      }> = []
      for (const { threadId, runs, childThreads } of report.threads) {
        const thread = await tx.devUsageThread.findFirst({
          select: { id: true, organizationId: true, teamId: true, projectId: true, taskId: true, environmentId: true },
          where: { environmentId: environment.id, threadId, requestedAt: { not: null } },
        })
        if (thread) matched.push({ thread, runs, childThreads })
      }
      // Lock tickets in canonical taskId order so concurrent heartbeats cannot deadlock on advisory locks.
      matched.sort((a, b) => a.thread.taskId.localeCompare(b.thread.taskId))
      for (const { thread, runs, childThreads } of matched) {
        received = true
        let added = false
        for (const run of runs) added = (await recordRun(tx, thread, run, observedAt))[0]?.added || added
        if (childThreads?.length) await trackDiscoveredChildren(tx, thread, childThreads)
        await tx.devUsageThread.update({ where: { id: thread.id },
          // Compare receipt and request on the server clock. The run ledger above
          // still orders counter updates by the signed sample time.
          data: { observedAt: now, ...(added ? { changedAt: observedAt } : {}) } })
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
    -- A partial report finishes a batch. If a different batch answered while
    -- this one was outstanding, the serial reader missed our response or
    -- overran its lease. Offer the missed batch again, never advance past it.
    WITH latest AS (
      SELECT requested_at, max(observed_at) AS received_at
      FROM dev_usage_threads
      WHERE environment_id IN (${within}) AND requested_at > ${new Date(+now - USAGE_BATCH_LEASE_MS)}::timestamp
      GROUP BY requested_at ORDER BY requested_at DESC LIMIT 1
    ), pending AS (
      -- A slow report can trigger a fresh read of the same thread in
      -- this heartbeat. Its receipt cannot also answer the new request.
      SELECT requested_at FROM latest WHERE received_at IS NULL OR received_at <= requested_at
    ), due AS (
      -- Verification happens per registration. A backlog at one stale
      -- registration must not hide another registration's oldest batch.
      SELECT thread.id, thread.environment_id, thread.thread_id, thread.requested_at,
        row_number() OVER (PARTITION BY thread.environment_id
          ORDER BY thread.requested_at NULLS FIRST, thread.id) AS batch_position
      FROM dev_usage_threads thread LEFT JOIN dev_thread_links link
        ON link.environment_id = thread.environment_id AND link.thread_id = thread.thread_id
      WHERE thread.environment_id IN (${within}) AND CASE WHEN EXISTS (SELECT FROM pending)
        THEN ${received} AND thread.requested_at = (SELECT requested_at FROM pending)
        ELSE thread.requested_at IS NULL OR thread.requested_at < CASE
        WHEN greatest(thread.changed_at, link.updated_at) > ${new Date(+now - 86_400_000)}
        THEN ${new Date(+now - 300_000)}::timestamp ELSE ${new Date(+now - 86_400_000)}::timestamp END END
    )
    SELECT id, environment_id AS "environmentId", thread_id AS "threadId" FROM due
    WHERE batch_position <= ${T3_THREAD_USAGE_THREADS_MAX}
    ORDER BY requested_at NULLS FIRST, id`
  // Respect queue order across registrations on the same Computer.
  for (const id of new Set(due.map(row => row.environmentId))) {
    const environment = environments.find(row => row.id === id)
    if (!environment || !await proven(environment)) continue
    const threads = due.filter(row => row.environmentId === id)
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

const numOrNull = (value: bigint | number | null) => (value === null ? null : Number(value))

/** What one ticket's coding harnesses and Nessie agents used. Caller has verified ticket read access. */
export const readDevTicketUsage = async (db: Db, ticket: {
  organizationId: string; teamId: string; projectId: string; taskId: string
}): Promise<DevTicketUsage> => {
  const [threads, ledgerRows] = await Promise.all([
    db.devUsageThread.findMany({
      where: ticket,
      select: { role: true, runs: { orderBy: { ordinal: 'asc' } } },
    }),
    db.$queryRaw<Array<{
      billing: 'billed' | 'subscription' | 'local'
      provider: string
      model: string
      calls: number
      inputTokens: bigint | null
      cacheReadTokens: bigint | null
      cacheWriteTokens: bigint | null
      outputTokens: bigint | null
    }>>`
      WITH ticket_work_threads AS (
        SELECT w.thread_id FROM agent_ticket_work w
        WHERE w.organization_id = ${ticket.organizationId}::uuid
          AND w.project_id = ${ticket.projectId}::uuid
          AND w.task_id = ${ticket.taskId}::uuid
      ),
      root_runs AS (
        SELECT r.id FROM runs r
        JOIN agent_ticket_work w ON w.id = r.ticket_work_id
        WHERE w.organization_id = ${ticket.organizationId}::uuid
          AND w.project_id = ${ticket.projectId}::uuid
          AND w.task_id = ${ticket.taskId}::uuid
      ),
      ticket_runs AS (
        SELECT id FROM root_runs
        UNION
        SELECT r.id FROM runs r
        WHERE r.delegation_root_run_id IN (SELECT id FROM root_runs)
        UNION
        SELECT d.target_run_id AS id FROM agent_delegations d
        WHERE d.parent_run_id IN (SELECT id FROM root_runs)
          AND d.target_run_id IS NOT NULL
      ),
      matched_ids AS (
        SELECT e.id FROM token_ledger_events e
        WHERE e.organization_id = ${ticket.organizationId}::uuid
          AND e.team_id = ${ticket.teamId}::uuid
          AND e.task_id = ${ticket.taskId}::uuid
          AND (e.project_id IS NULL OR e.project_id = ${ticket.projectId}::uuid)
        UNION
        SELECT e.id FROM token_ledger_events e
        WHERE e.organization_id = ${ticket.organizationId}::uuid
          AND e.team_id = ${ticket.teamId}::uuid
          AND e.thread_id IN (SELECT thread_id FROM ticket_work_threads)
        UNION
        SELECT e.id FROM token_ledger_events e
        WHERE e.organization_id = ${ticket.organizationId}::uuid
          AND e.team_id = ${ticket.teamId}::uuid
          AND e.run_id IN (SELECT id FROM ticket_runs)
      ),
      grouped AS (
        SELECT
          CASE e.billing_source::text
            WHEN 'ledger' THEN 'billed'
            WHEN 'local_device' THEN 'local'
            ELSE 'subscription'
          END AS billing,
          e.provider,
          e.model,
          COUNT(*)::int AS calls,
          -- Normalize to inclusive input (uncached + cache reads + cache writes) to match coding harness totals.
          -- Nessie connectors omit zero cache counts (stored as NULL), so plain SUM preserves reported cache totals
          -- while returning NULL only when no call in the group reported cache counters.
          CASE WHEN COUNT(e.input_tokens) = 0 THEN NULL
            ELSE SUM(COALESCE(e.input_tokens, 0)
              + COALESCE(e.cache_read_tokens, e.cached_input_tokens, 0)
              + COALESCE(e.cache_write_tokens, 0))::bigint END AS "inputTokens",
          SUM(COALESCE(e.cache_read_tokens, e.cached_input_tokens))::bigint AS "cacheReadTokens",
          SUM(e.cache_write_tokens)::bigint AS "cacheWriteTokens",
          CASE WHEN COUNT(e.output_tokens) = 0 THEN NULL
            ELSE SUM(e.output_tokens)::bigint END AS "outputTokens"
        FROM token_ledger_events e
        JOIN matched_ids m ON m.id = e.id
        GROUP BY 1, e.provider, e.model
      )
      SELECT billing, provider, model, calls, "inputTokens", "cacheReadTokens", "cacheWriteTokens", "outputTokens"
      FROM grouped
      ORDER BY (CASE billing WHEN 'billed' THEN 0 ELSE 1 END),
        "inputTokens" DESC NULLS LAST, calls DESC, provider ASC, model ASC
      LIMIT 50`,
  ])
  const groups = new Map<string, Array<(typeof threads)[number]['runs'][number] & { role: string }>>()
  let missingRuns = 0
  for (const { role, runs } of threads) {
    missingRuns += Math.max(0, (runs.at(-1)?.ordinal ?? 0) - runs.length)
    for (const run of runs) {
      // It never reached a model, so it says nothing about what the work costs.
      if (run.coverage === 'not_started') continue
      const key = JSON.stringify([role, run.provider ?? null, run.models, run.effort])
      groups.set(key, [...groups.get(key) ?? [], { ...run, role }])
    }
  }
  const rows = [...groups.values()].map(runs => {
    const reported = runs.filter(run => run.coverage !== 'unavailable')
    // A cache counter some of the runs lack would read as a smaller share of the input than it was.
    const cache = (read: (run: (typeof runs)[number]) => bigint | null) =>
      reported.some(run => read(run) === null) ? null : plus(reported.map(read))
    return {
      role: runs[0]!.role, provider: runs[0]!.provider ?? null, models: runs[0]!.models, effort: runs[0]!.effort,
      runs: runs.length,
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
  const agentRows = ledgerRows.map(row => ({
    billing: row.billing,
    provider: row.provider.slice(0, 120),
    model: row.model.slice(0, 200),
    calls: row.calls,
    inputTokens: numOrNull(row.inputTokens),
    cacheReadTokens: numOrNull(row.cacheReadTokens),
    cacheWriteTokens: numOrNull(row.cacheWriteTokens),
    outputTokens: numOrNull(row.outputTokens),
  }))
  return DevTicketUsageSchema.parse({ rows, agentRows, missingRuns })
}

import { Prisma, type PrismaClient } from '@prisma/client'

import { QUEUE_NOTIFY_CHANNEL } from './queue.js'

// The typed run ↔ job link (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// D1) from the readers' side: how a run's `run.execute` job is found, and the
// one-release backfill that links the history rows written before
// `queue_jobs.run_id` existed. The `queue_job_run_link` trigger links every
// insert, and migration 20261012170000 linked every row that was live when it
// ran, in the same transaction; so only a `done` or `dead` row can lack the
// link, and nothing that decides liveness ever reads one.

/** The topic whose jobs carry `queue_jobs.run_id`. */
export const RUN_EXECUTE_TOPIC = 'run.execute'

const RUN_ID_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'

/**
 * Find a run's `run.execute` job through the typed link, with the caller's own
 * `findFirst` — its select, its order, its transaction.
 *
 * ONE-RELEASE FALLBACK (D1): when the link finds nothing, the run may be old
 * enough that its job is a history row the backfill has not reached, and only
 * then is it looked for by `payload.runId`. A run whose job was written since
 * the link existed never takes the second read. Remove the fallback at the
 * plan's contract step, once the `queue.run_job_link_backfill` job is `done`.
 */
export const findRunExecuteJob = async <T>(
  runId: string,
  find: (where: Prisma.QueueJobWhereInput) => Promise<T | null>,
): Promise<T | null> =>
  (await find({ topic: RUN_EXECUTE_TOPIC, runId }))
  ?? find({ topic: RUN_EXECUTE_TOPIC, runId: null, payload: { path: ['runId'], equals: runId } })

/**
 * The backfill (one release only, D1) is one keyed queue job for the whole
 * deployment, not a sweep every worker repeats: it walks `queue_jobs` once in
 * primary-key order, a bounded page per statement, and keeps its cursor in its
 * own payload, so a drain hands the walk on rather than restarting it.
 */
export const RUN_JOB_LINK_BACKFILL_TOPIC = 'queue.run_job_link_backfill'
const RUN_JOB_LINK_BACKFILL_ATTEMPTS = 10

/** Rows read per page: the bound on one statement, whatever the page finds. */
export const RUN_JOB_LINK_BACKFILL_PAGE_SIZE = 5_000

/**
 * Schedule the backfill. Every worker calls it at boot and the idempotency key
 * makes it one job: a finished walk stays finished, and one that dead-lettered
 * (a database outage spent its attempts) is put back with its cursor, gaining
 * attempts rather than resetting `attempt`, which stays the claim fence.
 */
export const scheduleRunJobLinkBackfill = async (
  prisma: Pick<PrismaClient, '$executeRaw'>,
): Promise<boolean> => {
  const scheduled = await prisma.$executeRaw(Prisma.sql`
    INSERT INTO queue_jobs (topic, payload, status, attempt, max_attempts, enqueued_at, idempotency_key)
    VALUES (${RUN_JOB_LINK_BACKFILL_TOPIC}, ${JSON.stringify({ afterId: null })}::jsonb, 'pending', 0,
      ${RUN_JOB_LINK_BACKFILL_ATTEMPTS}, now(), ${RUN_JOB_LINK_BACKFILL_TOPIC})
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL
    DO UPDATE SET status = 'pending', max_attempts = queue_jobs.attempt + ${RUN_JOB_LINK_BACKFILL_ATTEMPTS},
      error_message = NULL, locked_until = NULL, enqueued_at = now()
    WHERE queue_jobs.status = 'dead'
    RETURNING pg_notify(${QUEUE_NOTIFY_CHANNEL}, topic)
  `)
  return Number(scheduled) > 0
}

/** Where the walk resumes: the last id of the last page it recorded, or the start. */
export const runJobLinkBackfillCursor = (payload: unknown): string | null => {
  const afterId = typeof payload === 'object' && payload !== null
    ? (payload as Record<string, unknown>)['afterId']
    : null
  return typeof afterId === 'string' && new RegExp(RUN_ID_PATTERN, 'i').test(afterId) ? afterId : null
}

export type RunJobLinkPage = {
  /** The page's last id; null when the walk has passed the end of the table. */
  lastId: string | null
  linked: number
  /** The cursor moved: false for a non-empty page means the claim was lost. */
  progressed: boolean
}

/**
 * One page of the backfill as one statement: link the unlinked `run.execute`
 * rows among the next `pageSize` rows after `afterId`, and record the page's
 * last id as the job's cursor, fenced on its claim — a superseded holder may
 * still link rows, which is idempotent, but never moves the cursor.
 *
 * Only a history row is written. A live row carries its link already, so the
 * update's condition rejects it without taking its lock, and no claim or settle
 * running at the same moment is waited on. Bounded by the rows it reads rather
 * than the rows it finds, so the whole walk is one pass over the table.
 */
export const linkRunJobHistoryPage = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  input: { afterId: string | null; claim: { attempt: number; id: string }; pageSize?: number },
): Promise<RunJobLinkPage> => {
  const pageSize = input.pageSize ?? RUN_JOB_LINK_BACKFILL_PAGE_SIZE
  const rows = await prisma.$queryRaw<Array<{ last_id: string | null; linked: number; progressed: boolean }>>(
    Prisma.sql`
      WITH page AS (
        SELECT id FROM queue_jobs
        WHERE ${input.afterId}::uuid IS NULL OR id > ${input.afterId}::uuid
        ORDER BY id
        LIMIT ${pageSize}
      ), last_row AS (
        SELECT id FROM page ORDER BY id DESC LIMIT 1
      ), linked AS (
        UPDATE queue_jobs AS job
        SET run_id = (job.payload ->> 'runId')::uuid
        FROM page
        WHERE job.id = page.id
          AND job.topic = ${RUN_EXECUTE_TOPIC}
          AND job.run_id IS NULL
          AND job.payload ->> 'runId' ~* ${RUN_ID_PATTERN}
        RETURNING job.id
      ), progress AS (
        UPDATE queue_jobs
        SET payload = jsonb_build_object('afterId', (SELECT id::text FROM last_row))
        WHERE id = ${input.claim.id}::uuid
          AND attempt = ${input.claim.attempt}
          AND status = 'processing'
          AND EXISTS (SELECT 1 FROM last_row)
        RETURNING id
      )
      SELECT
        (SELECT id::text FROM last_row) AS last_id,
        (SELECT count(*)::int FROM linked) AS linked,
        EXISTS (SELECT 1 FROM progress) AS progressed
    `,
  )
  const row = rows[0]
  return { lastId: row?.last_id ?? null, linked: row?.linked ?? 0, progressed: row?.progressed ?? false }
}

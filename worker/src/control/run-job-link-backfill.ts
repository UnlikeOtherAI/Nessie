import { setTimeout as delay } from 'node:timers/promises'

import type { PrismaClient } from '@prisma/client'
import {
  linkRunJobHistoryPage,
  RUN_JOB_LINK_BACKFILL_TOPIC,
  runJobLinkBackfillCursor,
  scheduleRunJobLinkBackfill,
} from '@nessie/db'
import type { PgQueueProvider, QueueJob } from '@nessie/runtime'

// ONE RELEASE ONLY (docs/plans/2026-10-12-run-liveness-and-ownership.md, D1):
// links the `run.execute` history rows written before `queue_jobs.run_id`
// existed, so the readers' `payload.runId` fallback (`findRunExecuteJob`) can
// be removed. Delete this file, its registration in `worker/src/index.ts` and
// the backfill half of `packages/db/src/run-job-link.ts` with that fallback, at
// the plan's contract step, once the job is `done`.

/** The pause between pages: one pass over `queue_jobs` has no reason to hurry the database. */
const PAGE_PAUSE_MS = 100

/**
 * Walk from the job's cursor to the end of the table, a page at a time. The
 * queue's signal ends the walk between pages — a drain releases the job and
 * the next worker resumes from the cursor the last page recorded — and a page
 * that could not record its cursor means the claim was lost, so this holder
 * stops rather than walking beside its successor.
 */
export const backfillRunJobLinks = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  job: Pick<QueueJob, 'attempt' | 'id' | 'payload'>,
  options: { pageSize?: number; pauseMs?: number; signal: AbortSignal },
): Promise<number> => {
  let afterId = runJobLinkBackfillCursor(job.payload)
  let linked = 0
  for (;;) {
    options.signal.throwIfAborted()
    const page = await linkRunJobHistoryPage(prisma, {
      afterId,
      claim: job,
      ...(options.pageSize === undefined ? {} : { pageSize: options.pageSize }),
    })
    linked += page.linked
    if (page.lastId === null) break
    if (!page.progressed) {
      throw new Error(`Run job link backfill ${job.id} lost its claim at attempt ${job.attempt}`)
    }
    afterId = page.lastId
    await delay(options.pauseMs ?? PAGE_PAUSE_MS, undefined, { signal: options.signal })
  }
  console.info(JSON.stringify({ service: 'worker', event: 'run_job_link_backfill.finished', linked }))
  return linked
}

/** Subscribe the walk and schedule its one job; every worker does both, and the key keeps it one. */
export const startRunJobLinkBackfill = (deps: {
  abortSignal: AbortSignal
  prisma: PrismaClient
  subscribe: PgQueueProvider['subscribe']
}): void => {
  deps.subscribe(
    RUN_JOB_LINK_BACKFILL_TOPIC,
    async (job, { signal }) => {
      await backfillRunJobLinks(deps.prisma, job, { signal })
    },
    { signal: deps.abortSignal },
  )
  // A boot that cannot reach the database leaves scheduling to the next boot;
  // the readers' fallback covers every unlinked row meanwhile.
  void scheduleRunJobLinkBackfill(deps.prisma).catch((error: unknown) => {
    console.error('[worker.run-job-link-backfill] could not schedule the backfill', error)
  })
}

import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  TICKET_WORK_SESSION_TOPIC, TICKET_WORK_SWEEP_TOPIC, TICKET_WORK_THREAD_MESSAGE_TOPIC,
  TicketWorkSessionJobPayloadSchema, TicketWorkThreadMessageJobPayloadSchema,
  SupportDispatch, TRIGGER_TICKET_DISPATCH_TOPIC, TriggerTicketDispatchJobPayloadSchema, type TicketWorkSweepJobPayload,
} from '@nessie/schemas'

import { dispatchSupportReport } from './support-triage.js'
import { dispatchTicketThreadMessage } from './ticket-thread-message-dispatch.js'
import { dispatchTicketEvent } from './ticket-trigger-dispatch.js'
import { resumeLegacyTicketQueue } from './ticket-work-migration.js'
import { dispatchTicketWorkSession } from './ticket-work-session-wake.js'
import { sweepStalledTicketWork } from './ticket-work-stall-wake.js'
import { enqueueQueueJob } from '../queue.js'
import { startDevThreadRequests } from './dev-thread-requests.js'
import { sweepStandaloneVerification } from './standalone-verification-sweep.js'

/** Recover lost dispatches, drain the retired machine queue, and wake an agent
 * once when its ticket stalled (docs/standards/ticket-stalls.md). Timing the
 * next progress check belongs to the agent's workflow and check_back_in.
 */
export const TICKET_WORK_SWEEP_INTERVAL_MS = 60_000
const LOST_JOB_HORIZON_MS = 24 * 60 * 60 * 1000
const LOST_JOB_RECOVERED = '[recovered by ticket-work.sweep]'

type LostJob = { id: string; topic: string; payload: unknown }

/**
 * The ticket dispatch jobs the queue gave up on, dispatched once more. A job
 * is marked recovered first, so a dispatch that throws again is not retried
 * every minute for a day.
 */
export const recoverLostTicketJobs = async (
  prisma: PrismaClient, now: Date, limit = 20, humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<number> => {
  const since = new Date(now.getTime() - LOST_JOB_HORIZON_MS)
  const jobs = await prisma.$queryRaw<LostJob[]>(Prisma.sql`
    SELECT id::text AS id, topic, payload FROM queue_jobs
    WHERE topic IN (${TRIGGER_TICKET_DISPATCH_TOPIC}, ${TICKET_WORK_THREAD_MESSAGE_TOPIC}, ${TICKET_WORK_SESSION_TOPIC})
      AND status = 'dead'
      AND enqueued_at >= ${since}
      AND position(${LOST_JOB_RECOVERED} in coalesce(error_message, '')) = 0
    ORDER BY enqueued_at ASC
    LIMIT ${limit}
  `)
  let recovered = 0
  for (const job of jobs) {
    // The claim: one sweep marks the job, and only the one whose mark landed
    // dispatches it. Another sweep that read the same job finds it marked.
    const claimed = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      UPDATE queue_jobs
      SET error_message = trim(coalesce(error_message, '') || ' ' || ${LOST_JOB_RECOVERED})
      WHERE id::text = ${job.id}
        AND status = 'dead'
        AND position(${LOST_JOB_RECOVERED} in coalesce(error_message, '')) = 0
      RETURNING id::text AS id`)
    if (claimed.length === 0) continue
    try {
      if (job.topic === TRIGGER_TICKET_DISPATCH_TOPIC) {
        const report = SupportDispatch.safeParse(job.payload)
        if (report.success) await dispatchSupportReport(prisma, report.data, humanAuthorityAdmission)
        else await dispatchTicketEvent(prisma, TriggerTicketDispatchJobPayloadSchema.parse(job.payload),
          { humanAuthorityAdmission })
      } else if (job.topic === TICKET_WORK_SESSION_TOPIC) {
        // A session's wake decides once per report of it, by its own key.
        await dispatchTicketWorkSession(prisma, TicketWorkSessionJobPayloadSchema.parse(job.payload),
          { humanAuthorityAdmission })
      } else {
        await dispatchTicketThreadMessage(prisma, TicketWorkThreadMessageJobPayloadSchema.parse(job.payload),
          { humanAuthorityAdmission })
      }
      recovered += 1
    } catch (error) {
      console.error('[worker.ticket-work-sweep] lost job recovery failed', JSON.stringify({ jobId: job.id }), error)
    }
  }
  return recovered
}

export const runTicketWorkSweep = async (
  prisma: PrismaClient,
  input: { now?: Date; limit?: number; machinesOnly?: boolean; humanAuthorityAdmission?: HumanAuthorityAdmission } = {},
): Promise<void> => {
  const take = input.limit ?? 200
  for (let after: string | null = null; ;) {
    const records: Array<{ id: string }> = await prisma.agentTicketWork.findMany({
      where: { status: { in: ['queued', 'waiting_machine'] }, triggerId: { not: null },
        ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' }, take, select: { id: true },
    })
    for (const record of records) {
      try {
        await resumeLegacyTicketQueue(prisma, record.id)
      } catch (error) {
        console.error('[worker.ticket-work-sweep] migration failed', JSON.stringify({ workId: record.id }), error)
      }
    }
    if (records.length < take) break
    after = records[records.length - 1]!.id
  }
  if (!input.machinesOnly) {
    const now = input.now ?? new Date()
    await recoverLostTicketJobs(prisma, now, 20, input.humanAuthorityAdmission)
    await sweepStalledTicketWork(prisma, { now, humanAuthorityAdmission: input.humanAuthorityAdmission })
    await sweepStandaloneVerification(prisma, now)
  }
}

/**
 * Enqueue `ticket-work.sweep` once a minute. The idempotency key is the
 * minute's bucket, so every worker replica may tick and one job runs per
 * window; the job subscriber (`worker-subscriptions-integrations.ts`) runs it.
 */
export const enqueueTicketWorkSweep = (prisma: PrismaClient, at: Date = new Date()): Promise<boolean> => {
  const bucket = String(Math.floor(at.getTime() / TICKET_WORK_SWEEP_INTERVAL_MS))
  const payload: TicketWorkSweepJobPayload = { bucket }
  return enqueueQueueJob(prisma, {
    idempotencyKey: `${TICKET_WORK_SWEEP_TOPIC}:${bucket}`,
    payload,
    topic: TICKET_WORK_SWEEP_TOPIC,
  })
}

export const startTicketWorkSweep = (deps: Parameters<typeof startDevThreadRequests>[0]): (() => void) => {
  const stopRequests = startDevThreadRequests(deps)
  const timer = setInterval(() => {
    if (deps.abortSignal.aborted) return
    void enqueueTicketWorkSweep(deps.prisma).catch((error: unknown) => {
      console.error('[worker.ticket-work-sweep] enqueue failed', error)
    })
  }, TICKET_WORK_SWEEP_INTERVAL_MS)
  timer.unref()
  return () => {
    stopRequests()
    clearInterval(timer)
  }
}

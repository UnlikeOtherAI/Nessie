import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  TICKET_STALL_IDLE_MS, TICKET_STALL_WAKE_HORIZON_MS, TicketChangedStoredConfigSchema,
} from '@nessie/schemas'
import { readStalledTickets, type StalledTicket } from '@nessie/team-admin'

import { settleTicketDelivery } from './ticket-trigger-settle.js'
import { lockTicketWake } from './ticket-wake-lock.js'
import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam } from './ticket-work-seam.js'
import type { RetryContext } from './trigger-run.js'

/**
 * The sweep's half of the stall check (docs/standards/ticket-stalls.md): a
 * ticket In progress whose own agent left it with nothing running, scheduled
 * or asked wakes that agent once, so it decides what the ticket needs.
 *
 * Once per stretch: a record whose last wake was this one is not woken again
 * until something else wakes it. An agent that has nothing to add is therefore
 * never asked again and again, and the ticket stays on the list people read.
 */

/** A stall the ticket's own agent can resolve. The others wait for a person, a machine or another ticket. */
const WAKEABLE = new Set<StalledTicket['reason']>(['idle', 'merged'])
const CANDIDATE_LIMIT = 200
const WAKES_PER_SWEEP = 10

const minutes = (stall: StalledTicket, now: Date) => Math.round((now.getTime() - stall.since.getTime()) / 60_000)

const told = (stall: StalledTicket, now: Date) => ({
  text: `${stall.reason === 'merged'
    ? 'The pull request merged, but this ticket is still In progress'
    : 'This ticket is still In progress, but nothing is moving it'}. Nothing has happened on it for `
    + `${minutes(stall, now)} minutes: no run and no reported coding session is at work, no check-back is set and no `
    + 'question waits for an answer. Read the ticket and its comments, then do what it needs: continue the work, ask '
    + 'the person who can unblock it, set check_back_in for what you are waiting for, or move the ticket to where it '
    + 'belongs. This check comes once: it is not repeated until something else wakes you on this ticket.',
  summary: stall.reason === 'merged' ? 'the pull request merged and the ticket did not move' : 'nothing else is scheduled',
})

type StallWakeOptions = {
  followedWakeAt?: Date | null
  humanAuthorityAdmission?: HumanAuthorityAdmission
  now?: Date
  retry?: RetryContext
  seam?: TicketWorkSeam
}

/** The stall as it is now, or null once the record moved, was scheduled or was already told. */
const currentStall = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { followedWakeAt: Date | null; now: Date; workId: string },
): Promise<StalledTicket | null> => {
  const work = await prisma.agentTicketWork.findUnique({
    where: { id: input.workId },
    select: {
      lastWakeAt: true, lastWakeReason: true, organizationId: true, projectId: true, status: true, taskId: true,
    },
  })
  if (!work || work.status !== 'active' || work.lastWakeReason === 'quiet'
    || (work.lastWakeAt?.getTime() ?? null) !== (input.followedWakeAt?.getTime() ?? null)) return null
  const [stall] = await readStalledTickets(prisma, {
    now: input.now, organizationId: work.organizationId, projectId: work.projectId, taskIds: [work.taskId],
  })
  return stall && WAKEABLE.has(stall.reason) && stall.work?.id === input.workId ? stall : null
}

/**
 * Wake one stalled record. The stall is read again under the record's wake
 * lock, so whatever moved it meanwhile means no wake: no delivery on a first
 * attempt, a settled row on the delivery-retry poller's.
 */
export const wakeStalledTicketWork = async (
  prisma: PrismaClient, workId: string, options: StallWakeOptions = {},
): Promise<void> => {
  const now = options.now ?? new Date()
  const record = await prisma.agentTicketWork.findUnique({
    where: { id: workId },
    select: {
      id: true, lastWakeAt: true, organizationId: true, projectId: true, startedAt: true, taskId: true,
      trigger: { select: { id: true, agentId: true, config: true, targetChannelId: true } },
    },
  })
  const trigger = record?.trigger
  const config = TicketChangedStoredConfigSchema.safeParse(trigger?.config)
  const followedWakeAt = options.retry ? options.followedWakeAt : record?.lastWakeAt ?? null
  const seen = followedWakeAt === undefined ? null : await currentStall(prisma, { followedWakeAt, now, workId })
  if (!record || !trigger?.agentId || !config.success || followedWakeAt === undefined || !seen) {
    if (options.retry?.reuseDeliveryId) {
      await prisma.agentTriggerDelivery.updateMany({
        where: { id: options.retry.reuseDeliveryId, status: 'failed', nextRetryAt: options.retry.retryLeaseUntil },
        data: { status: 'skipped', errorMessage: 'no_longer_applies', nextRetryAt: null },
      })
    }
    return
  }
  const seam = options.seam ?? createTicketWorkSeam(prisma, options.humanAuthorityAdmission)
  const candidate = {
    id: trigger.id, agentId: trigger.agentId, organizationId: record.organizationId,
    targetChannelId: trigger.targetChannelId, config: config.data,
  }
  const prepared = await seam.prepare?.({ trigger: candidate, workId: record.id }) ?? candidate
  await settleTicketDelivery(prisma, {
    triggerId: trigger.id,
    dedupeKey: `quiet:${record.id}:${(followedWakeAt ?? record.startedAt).toISOString()}`,
    base: {
      taskId: record.taskId, eventType: 'quiet', originKind: 'system',
      followedWakeAt: followedWakeAt?.toISOString() ?? null,
    },
    decision: { kind: 'follow', source: 'quiet', workId: record.id, wakeReason: 'quiet', untrusted: false },
    ...(options.retry ? { retry: options.retry } : {}),
    claim: async (tx) => {
      await lockTicketWake(tx, record.id, record.taskId)
      return await currentStall(tx, { followedWakeAt, now, workId }) !== null
    },
    act: (tx, deliveryId) => seam.wakeTicketWork(tx, {
      trigger: prepared,
      task: { id: record.taskId, projectId: record.projectId },
      event: { id: record.id, eventType: 'quiet', createdAt: now, kind: 'quiet', described: told(seen, now) },
      workId: record.id,
      reason: 'quiet',
      untrusted: false,
      machineLess: false,
      resumes: false,
      deliveryId,
    }),
  })
}

/** Wake what stalled within the horizon, a few per sweep. Older work is on the list, not woken. */
export const sweepStalledTicketWork = async (
  prisma: PrismaClient,
  input: { humanAuthorityAdmission?: HumanAuthorityAdmission; now: Date },
): Promise<number> => {
  const { now } = input
  const records = await prisma.agentTicketWork.findMany({
    where: {
      status: 'active', triggerId: { not: null }, awaitingAnswerAt: null,
      lastWakeAt: { lte: new Date(now.getTime() - TICKET_STALL_IDLE_MS) },
      OR: [{ lastWakeReason: null }, { lastWakeReason: { not: 'quiet' } }],
      reminders: { none: { status: 'pending' } },
      runs: { none: { status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] } } },
      task: { archivedAt: null, status: 'in_progress' },
      trigger: { enabled: true, status: 'active', retiredAt: null },
    },
    // Newest first: work past the horizon never crowds out what can still be woken.
    orderBy: { lastWakeAt: 'desc' }, take: CANDIDATE_LIMIT,
    select: { id: true, organizationId: true, projectId: true, taskId: true },
  })
  const projects = new Map<string, typeof records>()
  for (const record of records) projects.set(record.projectId, [...(projects.get(record.projectId) ?? []), record])
  let woken = 0
  for (const [projectId, group] of projects) {
    const stalls = await readStalledTickets(prisma, {
      now, organizationId: group[0]!.organizationId, projectId, taskIds: group.map((record) => record.taskId),
    })
    for (const record of group) {
      const stall = stalls.find((row) => row.work?.id === record.id)
      if (!stall || !WAKEABLE.has(stall.reason)
        || now.getTime() - stall.since.getTime() > TICKET_STALL_WAKE_HORIZON_MS) continue
      if (woken >= WAKES_PER_SWEEP) return woken
      woken += 1
      try {
        await wakeStalledTicketWork(prisma, record.id, { humanAuthorityAdmission: input.humanAuthorityAdmission, now })
      } catch (error) {
        // One record that throws never stalls the rest; the next sweep reads it again.
        console.error('[worker.ticket-work-sweep] stall wake failed', JSON.stringify({ workId: record.id }), error)
      }
    }
  }
  return woken
}

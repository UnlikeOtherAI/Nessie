import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  parseGoalMetadata, completionProblems,
  TICKET_WORK_LIVE_STATUSES,
  TICKET_WORK_THREAD_EVENT_LABELS,
  type TicketWorkActivityEventType,
  type TicketWorkActivityPayload,
  type TicketWorkStateReason,
  type TicketWorkStatus,
  type TicketWorkThreadEvent,
} from '@nessie/schemas'

import { renumberTicketWorkQueueInTransaction } from './executor-standing-policy-queue.js'
import { syncTicketWorkClock } from './ticket-work-clock.js'
import { enqueueTicketWorkNews, ticketWorkStuckKey } from './ticket-work-news-queue.js'

/**
 * The work record's platform-owned transitions (docs/standards/ticket-work.md
 * → "Teardown, limits and session closes are the platform's"). Each runs in
 * the caller's transaction — the move that entered an end column, the edit
 * that disabled the trigger, the wake that found a limit spent — so a record
 * can never outlive the change that ended it.
 *
 * They live beside the standing policy's lifecycle, which ends records when a
 * fence ends the policy, rather than in team-admin: the executor fences that
 * end a policy are in this package.
 */

export type TicketWorkRecordRef = { id: string; taskId: string; triggerId: string | null; agentId: string }
export type TicketWorkMergeEvidence = {
  repositoryId: number
  pullNumber: number
  sourceId: string
  connectionId: string
  epochId: string
  target: string
  reviewedHead: string
  reviewerSessionId: string
  reviewTurn: number
  reviewerPolicyVersion: string
  reviewerProvider: string
  reviewerModel: string
  checks: string
  authorizationId: string
  authorizedSourceId: string
  authorizedConnectionId: string
  authorizedEpochId: string
  authorizedChecks: string
  resolvedFindings?: Record<string, string>
  deliveryReviewerSessionId: string
  deliveryReviewTurn: number
  deliveryReviewerPolicyVersion: string
  authorizedByRunId: string
  completedByRunId: string
  mergedByGitHubId: number
  mergeCommit: string
  mergedAt: string
}

type ActivityWriter = Pick<Prisma.TransactionClient, 'taskEvent'>

/**
 * One `work_*` row in the ticket's history. `by` names who caused it, as a
 * `TaskEvent.by` does; the platform acting on its own names nobody.
 */
export const recordTicketWorkActivity = async (
  tx: ActivityWriter,
  input: {
    work: TicketWorkRecordRef
    eventType: TicketWorkActivityEventType
    status: TicketWorkStatus
    reason: TicketWorkStateReason | null
    by?: string | null
    /** The `column_entered` whose move caused it, when a move did. */
    causeEventId?: string
    /** Why the work was where it left (T5): its offline machine, come back or stayed away. */
    previousReason?: TicketWorkStateReason
  },
): Promise<void> => {
  const payload: TicketWorkActivityPayload = {
    ...(input.by && input.by !== 'system' ? { by: input.by } : {}),
    origin: { kind: 'system' },
    workId: input.work.id,
    triggerId: input.work.triggerId,
    agentId: input.work.agentId,
    status: input.status,
    reason: input.reason,
    ...(input.causeEventId ? { causeEventId: input.causeEventId } : {}),
    ...(input.previousReason ? { previousReason: input.previousReason } : {}),
  }
  await tx.taskEvent.create({
    data: { taskId: input.work.taskId, eventType: input.eventType, payload },
  })
}

/**
 * One compact row in a work thread (`metadata.ticketWorkEvent`): why the
 * agent was woken, why the platform stopped it, or who cancelled its
 * reminder, labelled by `TICKET_WORK_THREAD_EVENT_LABELS`. Never ticket text:
 * the channel can be wider than the ticket's project. The one writer, which
 * team-admin re-exports.
 */
export const writeTicketWorkThreadRow = async (
  tx: Pick<Prisma.TransactionClient, 'message'>,
  input: { threadId: string; event: TicketWorkThreadEvent },
): Promise<void> => {
  await tx.message.create({
    data: {
      threadId: input.threadId,
      role: 'system',
      content: `${TICKET_WORK_THREAD_EVENT_LABELS[input.event.kind]}: ${input.event.summary}`,
      metadata: { ticketWorkEvent: input.event } as Prisma.InputJsonValue,
    },
  })
}

/**
 * `ticket.work.started`, `ticket.work.queued` and `ticket.work.ended`, in the
 * transaction that moved the record: the audit chain says what the platform
 * did with a ticket's work, beside the ticket's own history rows.
 */
export const writeTicketWorkAudit = async (
  tx: Prisma.TransactionClient,
  input: {
    action: 'ticket.work.started' | 'ticket.work.queued' | 'ticket.work.ended'
    by?: string | null
    metadata: Record<string, unknown>
    organizationId: string
    workId: string
  },
): Promise<void> => {
  const person = input.by && input.by !== 'system' && !input.by.startsWith('agent:') ? input.by : null
  await writeAuditEntryInTransaction(tx, {
    action: input.action,
    actorId: person ?? input.by ?? 'ticket-work',
    actorType: person ? 'user' : input.by?.startsWith('agent:') ? 'agent' : 'system',
    metadata: input.metadata as Prisma.InputJsonValue,
    organizationId: input.organizationId,
    outcome: 'success',
    requestId: `ticket-work:${input.workId}:${randomUUID()}`,
    resourceId: input.workId,
    resourceType: 'agent_ticket_work',
  })
}

/**
 * End one live record: its status and reason, its reminders cancelled, a
 * `work_ended` row on the ticket and `ticket.work.ended` on the audit chain.
 * The update is conditional on the record still being live, so a second end
 * racing this one changes nothing and writes no second row. Returns whether
 * this call ended it.
 *
 * Nothing ends as `failed`: work that cannot go on is parked. Work asked to
 * finish while its goal still lacks evidence is parked instead, for a person
 * to clear, and that parking is `stuck` news.
 *
 * `news` is the caller's decision (docs/standards/ticket-work.md →
 * "Started-work acknowledgement"): one ticket's end is news under its card;
 * an end that comes from a bulk teardown (a trigger switched off or deleted,
 * the agent or its owner gone, machine access or a board source removed, a
 * migration) is `quiet`, because the live card already shows it and removing
 * a trigger with 300 tickets must not write 300 messages.
 */
export const endTicketWork = async (
  tx: Prisma.TransactionClient,
  input: {
    work: TicketWorkRecordRef
    status: Extract<TicketWorkStatus, 'done' | 'cancelled'>
    reason: TicketWorkStateReason
    news: 'post' | 'quiet'
    /** A `TaskEvent.by`: the mover, `agent:<id>`, or `system`. */
    by?: string | null
    /** The `column_entered` whose move ended it; its end wake is matched by it. */
    causeEventId?: string
    mergeEvidence?: TicketWorkMergeEvidence
  },
): Promise<boolean> => {
  const endedAt = new Date()
  const before = await tx.agentTicketWork.findUnique({ where: { id: input.work.id },
    select: { status: true, goalMetadata: true, stuckAt: true } })
  const goal = parseGoalMetadata(before?.goalMetadata)
  if (input.status === 'done' && goal && completionProblems(goal, 0).length) {
    // Only a person can clear it, so it is a stuck parking with news of its own,
    // unless a bulk teardown parked it (quiet) or it is already in a stuck parking.
    // Work parked quietly before (the trigger off) becomes stuck now.
    const alreadyStuck = before?.status === 'parked' && before.stuckAt !== null
    const stuckAt = input.news === 'quiet' ? null : alreadyStuck ? before?.stuckAt ?? endedAt : endedAt
    await tx.agentTicketWork.update({ where: { id: input.work.id }, data: { status: 'parked', stuckAt,
      goalMetadata: { ...goal, suspension: { reason: 'blocked',
        detail: 'The ticket workflow ended, but required goal criteria still lack evidence.' } } as Prisma.InputJsonValue } })
    await syncTicketWorkClock(tx, input.work.id, endedAt)
    if (input.news === 'post' && before && !alreadyStuck) {
      const { organizationId } = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: input.work.id },
        select: { organizationId: true } })
      await enqueueTicketWorkNews(tx, { organizationId, workId: input.work.id, event: 'stuck',
        key: ticketWorkStuckKey(endedAt) })
    }
    return false
  }
  const { count } = await tx.agentTicketWork.updateMany({
    where: { id: input.work.id, status: { in: [...TICKET_WORK_LIVE_STATUSES] } },
    data: {
      status: input.status,
      stateReason: input.reason,
      endedAt,
      endedReason: input.reason,
      endedBy: input.by ?? 'system',
      queuePosition: null,
    },
  })
  if (count === 0) return false
  // Ended work stops the hours clock at the moment it ended.
  await syncTicketWorkClock(tx, input.work.id, endedAt)
  await tx.agentReminder.updateMany({
    where: { workId: input.work.id, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'work_ended' },
  })
  await recordTicketWorkActivity(tx, {
    work: input.work,
    eventType: 'work_ended',
    status: input.status,
    reason: input.reason,
    by: input.by ?? null,
    ...(input.causeEventId ? { causeEventId: input.causeEventId } : {}),
  })
  const record = await tx.agentTicketWork.findUniqueOrThrow({
    where: { id: input.work.id },
    select: { executorId: true, organizationId: true, policyId: true },
  })
  // Work that ended while it was queued leaves its place: the rest move up.
  if (before?.status === 'queued' && record.policyId) await renumberTicketWorkQueueInTransaction(tx, record.policyId)
  await writeTicketWorkAudit(tx, {
    action: 'ticket.work.ended',
    by: input.by ?? null,
    metadata: {
      executorId: record.executorId,
      policyId: record.policyId,
      reason: input.reason,
      status: input.status,
      taskId: input.work.taskId,
      triggerId: input.work.triggerId,
      ...(input.mergeEvidence ? { merge: input.mergeEvidence } : {}),
    },
    organizationId: record.organizationId,
    workId: input.work.id,
  })
  // One ticket's end is news under the work's card, posted once this commits.
  if (input.news === 'post') {
    await enqueueTicketWorkNews(tx, {
      organizationId: record.organizationId,
      workId: input.work.id,
      event: input.reason === 'merged' ? 'merged' : input.status === 'done' ? 'finished' : 'cancelled',
      key: 'end',
    })
  }
  return true
}

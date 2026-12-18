import { lockLiveTriggerAgent } from './trigger-fire-commit.js'
import { resolveTicketAuthorizerPerson } from './ticket-authorizer-people.js'
import { dispatchWorkflowTicketEvent } from './workflow-ticket-events.js'
import { dispatchBoardResearch } from './board-research-dispatch.js'
import { QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import {
  ColumnEnteredTaskEventPayloadSchema,
  CreatedTaskEventPayloadSchema,
  isTicketTriggerEventType,
  TaskEventAuthorshipSchema,
  TICKET_WORK_LIVE_STATUSES,
  TICKET_WORK_TERMINAL_STATUSES,
  TicketChangedStoredConfigSchema,
  TicketTriggerDeliveryPayloadSchema,
  TicketWorkActivityPayloadSchema,
  TicketWorkStatusSchema,
  type ColumnCategory,
  type TicketTriggerEventType,
  type TriggerTicketDispatchJobPayload,
} from '@nessie/schemas'
import { lockTriggerLaunchRevision } from '@nessie/db'
import { lockBoardResearchAgent, lockTicketForWork, resolveTaskHomeBoard } from '@nessie/team-admin'

import {
  decideTicketTrigger,
  type TicketEventFacts,
  type TicketWorkFacts,
} from './ticket-trigger-decision.js'
import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam, TicketWorkTrigger } from './ticket-work-seam.js'
import {
  settleTicketDelivery,
  type DeliveryBase,
  type SeamAct,
  type SettleClaim,
  type SettledDecision,
} from './ticket-trigger-settle.js'
import { dispatchTicketThreadMessage } from './ticket-thread-message-dispatch.js'
import { recordTriggerHealthFailure } from './trigger-health.js'
import type { RetryContext } from './trigger-run.js'

/**
 * `trigger.ticket.dispatch`: one `TaskEvent`, decided for every
 * `ticket_changed` trigger that can see it (docs/standards/ticket-work.md).
 *
 * Triggers are found by the indexed `scope_board_id` of the board the event
 * happened on — never by loading every trigger in the organisation — plus any
 * trigger that already has live work on the ticket, which follows it even to
 * another board. Each decision is `decideTicketTrigger`'s; this file loads its
 * facts and settles it as exactly one `agent_trigger_deliveries` row, deduped
 * on `ticket:<triggerId>:<taskEventId>`, beside whatever the work seam did.
 */

export type TicketDispatchOptions = {
  humanAuthorityAdmission?: HumanAuthorityAdmission
  seam?: TicketWorkSeam
  /** A retry of one failed delivery: only its trigger, reusing its row. */
  retry?: RetryContext & { triggerId: string }
}

type LoadedEvent = {
  id: string
  eventType: TicketTriggerEventType
  createdAt: Date
  facts: Omit<TicketEventFacts, 'authorCanEditBoard'>
  /** The author a `session` or `token` origin names: the member. */
  by: string | null
  boardId: string | null
  requestedTriggerId: string | null
  reviewedRules: readonly string[]
  task: { id: string; projectId: string }
}

/** The work records whose question a `comment_added` answered, as its writer stamped them. */
const answeredWorkIdsOf = (payload: unknown): string[] => {
  const ids = payload && typeof payload === 'object' ? (payload as Record<string, unknown>)['answeredWorkIds'] : undefined
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
}

const readEvent = async (
  prisma: PrismaClient,
  job: TriggerTicketDispatchJobPayload,
): Promise<LoadedEvent | null> => {
  const row = await prisma.taskEvent.findUnique({
    where: { id: job.taskEventId },
    select: {
      id: true,
      eventType: true,
      payload: true,
      createdAt: true,
      task: {
        select: {
          id: true, organizationId: true, projectId: true, boardId: true,
          // An epic starts no work (`epic_ticket`); its type as it stands now.
          typeId: true, assigneeAgentId: true, status: true, archivedAt: true,
        },
      },
    },
  })
  if (!row || row.task.organizationId !== job.organizationId || !row.task.projectId) return null
  if (!isTicketTriggerEventType(row.eventType)) return null
  // An origin that does not parse is `system`: it can start and steer nothing.
  const authorship = TaskEventAuthorshipSchema.safeParse(row.payload)
  const origin = authorship.success ? authorship.data.origin : { kind: 'system' as const }
  let toColumnId: string | null = null
  let fromColumnId: string | null = null
  let boardId: string | null = null
  if (row.eventType === 'column_entered') {
    const parsed = ColumnEnteredTaskEventPayloadSchema.safeParse(row.payload)
    if (parsed.success) {
      toColumnId = parsed.data.toColumnId
      fromColumnId = parsed.data.fromColumnId
      const column = await prisma.boardColumn.findUnique({
        where: { id: toColumnId },
        select: { boardId: true },
      })
      boardId = column?.boardId ?? null
    }
  } else if (row.eventType === 'created') {
    const parsed = CreatedTaskEventPayloadSchema.safeParse(row.payload)
    if (parsed.success) {
      toColumnId = parsed.data.columnId
      boardId = parsed.data.boardId
    }
  } else {
    boardId = (await resolveTaskHomeBoard(prisma, row.task))?.id ?? null
  }
  const request = row.payload as { triggerId?: unknown; pairedEventId?: string; reviewedRules?: unknown } | null
  // An assignment is paired with the placement at the time of the edit.
  // A later move must never turn the older assignment into a candidate.
  const paired = row.eventType === 'assigned' && request?.pairedEventId
    ? await prisma.taskEvent.findFirst({ where: { id: request.pairedEventId, taskId: row.task.id },
        select: { eventType: true, payload: true } }) : null
  const pairedColumnId = paired?.eventType === 'created'
    ? CreatedTaskEventPayloadSchema.safeParse(paired.payload).data?.columnId
    : ColumnEnteredTaskEventPayloadSchema.safeParse(paired?.payload).data?.toColumnId
  const requestedTriggerId = row.eventType === 'work_start_confirmed' && typeof request?.triggerId === 'string'
    ? request.triggerId : null
  if (row.eventType === 'work_start_confirmed' && !requestedTriggerId) return null
  return {
    reviewedRules: Array.isArray(request?.reviewedRules) ? request.reviewedRules : [],
    requestedTriggerId,
    id: row.id,
    eventType: row.eventType,
    createdAt: row.createdAt,
    facts: {
      eventType: row.eventType, origin, toColumnId, fromColumnId, answeredWorkIds: answeredWorkIdsOf(row.payload),
      pairedColumnId,
      ticketTypeId: row.task.typeId, pairedEventId: request?.pairedEventId,
      assignedAgentId: row.eventType === 'assigned' || row.eventType === 'work_start_confirmed'
        ? ((row.payload as { assigneeAgentId?: string } | null)?.assigneeAgentId ?? null)
        : row.task.assigneeAgentId,
    },
    by: authorship.success ? authorship.data.by ?? null : null,
    boardId,
    task: { id: row.task.id, projectId: row.task.projectId },
  }
}

/**
 * The live record, or for a column move the one this very move ended — named
 * by the `work_ended` row its teardown wrote with this event as its cause, so
 * a second move into an end column never re-announces an end an earlier move
 * (or a limit, or a disabled trigger) already caused.
 */
const readWork = async (
  prisma: PrismaClient,
  triggerId: string,
  event: LoadedEvent,
): Promise<TicketWorkFacts | null> => {
  const select = { id: true, status: true } as const
  const live = await prisma.agentTicketWork.findFirst({
    where: { triggerId, taskId: event.task.id, status: { in: [...TICKET_WORK_LIVE_STATUSES] } },
    select,
  })
  if (live) return { id: live.id, status: TicketWorkStatusSchema.parse(live.status), live: true }
  if (event.eventType !== 'column_entered') return null
  const endedBy = await prisma.taskEvent.findFirst({
    where: {
      taskId: event.task.id,
      eventType: 'work_ended',
      AND: [
        { payload: { path: ['causeEventId'], equals: event.id } },
        { payload: { path: ['triggerId'], equals: triggerId } },
      ],
    },
    select: { payload: true },
  })
  const workId = TicketWorkActivityPayloadSchema.safeParse(endedBy?.payload)
  const ended = workId.success
    ? await prisma.agentTicketWork.findFirst({
        where: { id: workId.data.workId, triggerId, status: { in: [...TICKET_WORK_TERMINAL_STATUSES] } },
        select,
      })
    : null
  return ended ? { id: ended.id, status: TicketWorkStatusSchema.parse(ended.status), live: false } : null
}

/** What the delivery says about this event, whatever was decided. */
const deliveryBase = (event: LoadedEvent): DeliveryBase => ({
  taskEventId: event.id,
  taskId: event.task.id,
  eventType: event.eventType,
  originKind: event.facts.origin.kind,
})

/** One decision on one event as one delivery row, deduped per trigger and event. */
const settle = (
  prisma: PrismaClient,
  input: {
    triggerId: string
    event: LoadedEvent
    decision: SettledDecision
    act?: SeamAct
    claim?: SettleClaim
    launchRevision?: string
    preparationError?: unknown
    retry?: RetryContext
  },
): Promise<void> => settleTicketDelivery(prisma, {
  triggerId: input.triggerId,
  dedupeKey: `ticket:${input.triggerId}:${input.event.id}`,
  base: deliveryBase(input.event),
  decision: input.decision,
  preparationError: input.preparationError,
  launchRevision: input.launchRevision,
  ...(input.claim ? { claim: input.claim } : {}),
  ...(input.act ? { act: input.act } : {}),
  ...(input.retry ? { retry: input.retry } : {}),
})

/** The work seam's call for a start, a re-entry, a follow or an end. */
const seamCall = (
  seam: TicketWorkSeam,
  decision: SettledDecision,
  trigger: TicketWorkTrigger,
  event: LoadedEvent,
): SeamAct | undefined => {
  if (decision.kind === 'skip') return undefined
  const common = { trigger, task: event.task, event }
  if (decision.kind === 'pickup') {
    // A pickup passed the origin rule, so its author is a board editor's id.
    const startedByUserId = event.by as string
    return (tx, deliveryId) => seam.startTicketWork(tx, { ...common, startedByUserId, deliveryId })
  }
  return (tx, deliveryId) =>
    seam.wakeTicketWork(tx, {
      ...common,
      workId: decision.workId,
      reason: decision.wakeReason,
      untrusted: decision.kind === 'follow' && decision.untrusted,
      machineLess: decision.kind === 'end',
      resumes: decision.kind === 'reentry',
      deliveryId,
    })
}

const CONFIG_INVALID_DETAIL =
  'This ticket trigger names no board, or its configuration no longer parses, so it matches nothing. '
  + 'Edit it on the Triggers page and choose its board again.'

/** A retried delivery whose event now means nothing: settled, never retried again. */
const settleStaleRetry = async (
  prisma: PrismaClient,
  retry: TicketDispatchOptions['retry'],
): Promise<void> => {
  if (!retry?.reuseDeliveryId) return
  await prisma.agentTriggerDelivery.updateMany({
    where: { id: retry.reuseDeliveryId, status: 'failed', nextRetryAt: retry.retryLeaseUntil },
    data: { status: 'skipped', errorMessage: 'no_longer_applies', nextRetryAt: null },
  })
}

export const dispatchTicketEvent = async (
  prisma: PrismaClient,
  job: TriggerTicketDispatchJobPayload,
  options: TicketDispatchOptions = {},
): Promise<void> => {
  const event = await readEvent(prisma, job)
  if (event && !options.retry && !options.seam && !event.requestedTriggerId &&
    ['created', 'assigned', 'column_entered'].includes(event.eventType)) {
    await dispatchWorkflowTicketEvent(prisma, job, options.humanAuthorityAdmission)
  }
  const triggers = event
    ? await prisma.agentTrigger.findMany({
        where: {
          type: 'ticket_changed',
          retiredAt: null,
          AND: [
            { OR: [{ ticketEventsAfter: null }, { ticketEventsAfter: { lt: event.createdAt } }] },
            ...(event.requestedTriggerId ? [{ id: event.requestedTriggerId }] : []),
          ],
          enabled: true,
          status: 'active',
          agent: { organizationId: job.organizationId },
          ...(options.retry ? { id: options.retry.triggerId } : {}),
          OR: [
            ...(event.boardId ? [{ scopeBoardId: event.boardId }] : []),
            { ticketWork: { some: { taskId: event.task.id, status: { in: [...TICKET_WORK_LIVE_STATUSES] } } } },
          ],
        },
        select: {
          id: true, agentId: true, config: true, targetChannelId: true, scopeBoardId: true, launchRevision: true,
        },
        orderBy: { createdAt: 'asc' },
      })
    : []
  if (!event || triggers.length === 0) {
    await settleStaleRetry(prisma, options.retry)
    return
  }

  const columnsByBoard = new Map<string, { id: string; category: ColumnCategory }[]>()
  const seam = options.seam ?? createTicketWorkSeam(prisma, options.humanAuthorityAdmission)
  const retry = options.retry ? { retry: options.retry } : {}

  for (const row of triggers) {
    const config = TicketChangedStoredConfigSchema.safeParse(row.config)
    if (!row.agentId || !row.scopeBoardId || !config.success) {
      await settle(prisma, {
        triggerId: row.id,
        event,
        decision: { kind: 'skip', source: 'follow', reason: 'config_invalid' },
        ...retry,
      })
      await recordTriggerHealthFailure(prisma, {
        error: { isReauthorizable: false, message: CONFIG_INVALID_DETAIL, reason: 'ticket_trigger_config_invalid' },
        triggerId: row.id,
      })
      continue
    }
    const boardId = row.scopeBoardId
    let columns = columnsByBoard.get(boardId)
    if (!columns) {
      columns = await prisma.boardColumn.findMany({ where: { boardId }, select: { id: true, category: true } })
      columnsByBoard.set(boardId, columns)
    }
    const work = await readWork(prisma, row.id, event)
    // Editing a guarded rule into a legacy rule cannot reinterpret a queued
    // half of a pair (or a manual assignment) as automatic permission.
    if (!work && event.reviewedRules.includes(row.id) && config.data.admission !== 'assignment_and_column') {
      await settleStaleRetry(prisma, options.retry)
      continue
    }
    if (config.data.boardResearch && !work && !event.requestedTriggerId) {
      await dispatchBoardResearch(prisma, { organizationId: job.organizationId, triggerId: row.id },
        options.humanAuthorityAdmission)
      continue
    }
    let trigger: TicketWorkTrigger = { id: row.id, agentId: row.agentId, organizationId: job.organizationId,
      targetChannelId: row.targetChannelId, config: config.data }
    if (seam.prepare) trigger = await seam.prepare({ trigger, ...(work ? { workId: work.id } : {}) })
    let authorCanEditBoard = false
    if (!trigger.ownerPreparationError && event.facts.origin.kind === 'session' && event.by) {
      try {
        authorCanEditBoard = (await resolveTicketAuthorizerPerson(prisma, { organizationId: job.organizationId,
          projectId: event.task.projectId, userId: event.by,
          ownerOrigin: trigger.ownerOrigin, ownerPeople: trigger.ownerPeople })).editor
      } catch (error) { trigger = { ...trigger, ownerPreparationError: error } }
    }
    const facts: TicketEventFacts = { ...event.facts, authorCanEditBoard }
    const evaluated = decideTicketTrigger(facts, { agentId: row.agentId, config: config.data, columns }, work)
    if (evaluated.kind === 'ignore' && !trigger.ownerPreparationError) {
      const unchanged = await prisma.agentTrigger.findFirst({
        where: { id: row.id, launchRevision: row.launchRevision }, select: { id: true },
      })
      if (!unchanged) throw new QueueRetryAfterError('The ticket rule changed during dispatch.', 1_000)
      await settleStaleRetry(prisma, options.retry)
      continue
    }
    const decision: SettledDecision = evaluated.kind === 'ignore'
      ? { kind: 'skip', source: 'follow', reason: 'no_longer_applies' } : evaluated
    const act = seamCall(seam, decision, trigger, event)
    await settle(prisma, { triggerId: row.id, event, decision, launchRevision: row.launchRevision,
      preparationError: trigger.ownerPreparationError,
      claim: async (tx) => {
        await lockBoardResearchAgent(tx, trigger.agentId)
        if (!await lockLiveTriggerAgent(tx, trigger.agentId)) return false
        await lockTriggerLaunchRevision(tx, row.id, row.launchRevision)
        // ClaimLost leaves no misleading skip on the ticket. Check again under
        // the ticket lock in case either half changed during owner admission.
        if (config.data.admission === 'assignment_and_column'
          && (decision.source === 'pickup' || decision.kind === 'reentry'
            || (decision.kind === 'skip' && decision.reentry))) {
          await lockTicketForWork(tx, event.task.id)
          if (decision.source === 'pickup') {
            const paired = event.facts.pairedEventId
            const assigned = event.eventType === 'assigned'
            if (!paired || !await tx.task.count({ where: { id: event.task.id,
              assignmentEventId: assigned ? event.id : paired,
              columnEventId: assigned ? paired : event.id } })) return false
          } else if (!work || !await tx.task.count({ where: {
            id: event.task.id, columnEventId: event.id,
            // A move consumed by a later assignment is part of the original
            // pickup. Replaying that move cannot re-enter its own work.
            agentWork: { none: { id: work.id, startedByEvent: { eventType: 'assigned',
              payload: { path: ['pairedEventId'], equals: event.id } } } },
          } })) {
            // A parked resume additionally proves both halves in the seam.
            return false
          }
        }
        if (!options.retry?.reuseDeliveryId) return true
        return Boolean(await tx.agentTriggerDelivery.findFirst({
          where: { id: options.retry.reuseDeliveryId, launchRevision: row.launchRevision, status: 'failed' },
          select: { id: true },
        }))
      },
      ...(act ? { act } : {}), ...retry })
  }
}

/**
 * The delivery-retry poller's arm for a ticket trigger: decide the stored
 * event again, for this trigger only, reusing the failed row. A ticket
 * trigger has no fixed thread, so the generic re-attempt cannot carry it.
 */
export const reattemptTicketTriggerDelivery = async (
  prisma: PrismaClient,
  input: {
    organizationId: string | null
    payload: unknown
    retryCount: number
    reuseDeliveryId: string
    retryLeaseUntil?: Date
    triggerId: string
  },
  options: Pick<TicketDispatchOptions, 'seam' | 'humanAuthorityAdmission'> = {},
): Promise<void> => {
  const parsed = TicketTriggerDeliveryPayloadSchema.safeParse(input.payload)
  if (!parsed.success || !input.organizationId) {
    await prisma.agentTriggerDelivery.updateMany({
      where: { id: input.reuseDeliveryId, status: 'failed', nextRetryAt: input.retryLeaseUntil },
      data: { nextRetryAt: null },
    })
    return
  }
  const retry = {
    reuseDeliveryId: input.reuseDeliveryId,
    retryLeaseUntil: input.retryLeaseUntil,
    retryCount: input.retryCount,
    triggerId: input.triggerId,
  }
  // A person's message in the work thread is decided by its own door.
  if (parsed.data.messageId) {
    await dispatchTicketThreadMessage(
      prisma,
      { organizationId: input.organizationId, messageId: parsed.data.messageId },
      { ...options, retry },
    )
    return
  }
  await dispatchTicketEvent(
    prisma,
    { organizationId: input.organizationId, taskEventId: parsed.data.taskEventId! },
    { ...options, retry },
  )
}

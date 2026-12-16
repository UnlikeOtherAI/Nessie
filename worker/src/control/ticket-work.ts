import { consumeTicketWorkOwner, prepareTicketWorkOwner } from './ticket-work-owner.js'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  closeTicketWorkQuestion,
  closeTicketWorkSessionsInTransaction,
  endTicketWork,
  enqueueTicketWorkSweep,
  lockTicketWorkPoliciesInTransaction,
  recordTicketWorkActivity,
} from '@nessie/executor-manage'
import { TICKET_WORK_LIVE_STATUSES, TICKET_WORK_STARTED_ACK_TOPIC } from '@nessie/schemas'
import {
  ensureTicketWorkThread, lockBoardResearchAgent, lockTicketColumn, lockTicketForWork,
  resolveTaskHomeBoard, ticketWorkThreadTitle,
} from '@nessie/team-admin'

import { combinedStartCurrent, confirmedStartCurrent } from './ticket-start-authority.js'
import { endColumnIds } from './ticket-trigger-decision.js'
import { describeWakeEvent, type WakeEventSource } from './ticket-work-events.js'
import {
  loadDetailSeen,
  queueTicketWorkRun,
} from './ticket-work-run.js'
import type {
  TicketWorkSeam,
  TicketWorkSeamOutcome,
  TicketWorkStartInput,
  TicketWorkTrigger,
  TicketWorkWakeInput,
} from './ticket-work-seam.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'
import { lockThreadRunSlot } from '../run/thread-serialization.js'
import { enqueueQueueJob } from '../queue.js'
import { privateTicketWorkTarget } from './private-ticket-work-admission.js'

/**
 * The ticket work seam as the worker wires it (docs/standards/ticket-work.md):
 * a pickup creates the work record and its thread, and every later wake goes
 * through that record. Both run inside the dispatcher's delivery transaction;
 * event, comment and author reads use that same transaction client. A root
 * client read could wait for a spare pool connection while every connection
 * is already held by a concurrent pickup.
 *
 * A start, a resume and an end are decided against where the ticket is **now**,
 * read under the ticket's work lock (`lockTicketColumn`), never against the
 * column the event named: the move that started work may have been undone
 * before this job ran, and the undoing move's own teardown takes the same
 * lock, so one of the two always sees what the other committed.
 */

/**
 * The target channel has to be where the agent still is: live and bound, and
 * still readable by the whole project audience â€” public, ordinary. A trigger
 * that lost it cannot work any ticket, so this is the trigger's health, not a
 * skip â€” the same classified failure a scheduled trigger records.
 */
export const assertTargetChannel = async (
  tx: Pick<Prisma.TransactionClient, 'channel'>,
  trigger: Pick<TicketWorkTrigger, 'agentId' | 'targetChannelId'>,
): Promise<string> => {
  const channelId = trigger.targetChannelId
  const channel = channelId
    ? await tx.channel.findFirst({
        where: { id: channelId, deletedAt: null, archivedAt: null },
        select: {
          dmKey: true,
          systemChannelType: true,
          type: true,
          visibility: true,
          _count: { select: { agentBindings: { where: { agentId: trigger.agentId } } } },
        },
      })
    : null
  if (!channelId || !channel || channel._count.agentBindings === 0) {
    throw new TriggerLaunchOriginError('agent_channel_access_lost', 'its agent is no longer in the target channel')
  }
  if (channel.visibility !== 'public' || channel.type !== 'standard' || channel.systemChannelType || channel.dmKey) {
    throw new TriggerLaunchOriginError(
      'agent_channel_access_lost',
      'its target channel is no longer a public project channel, so not every ticket reader could open its work threads',
    )
  }
  return channelId
}

const inColumns = (columnId: string | null, columnIds: Iterable<string>): boolean =>
  columnId !== null && new Set(columnIds).has(columnId)

const startTicketWork = async (
  tx: Prisma.TransactionClient,
  input: TicketWorkStartInput,
): Promise<TicketWorkSeamOutcome> => {
  const { trigger, task, event } = input
  await lockBoardResearchAgent(tx, trigger.agentId)
  const active = await tx.agentTrigger.findFirst({
    where: { id: trigger.id, retiredAt: null, enabled: true, status: 'active' },
    select: { ticketEventsAfter: true, createdAt: true },
  })
  if (!active || (active.ticketEventsAfter && event.createdAt <= active.ticketEventsAfter)) {
    return { outcome: 'refused', reason: 'no_longer_applies' }
  }
  const unknownEffects = await tx.agentTicketWorkEffect.count({ where: { agentId: trigger.agentId,
    organizationId: trigger.organizationId, state: { in: ['dispatched', 'unknown'] } } })
  const rules = await tx.agentTrigger.findMany({ where: { agentId: trigger.agentId, type: 'ticket_changed',
    enabled: true, status: 'active' }, select: { config: true } })
  const serial = trigger.config.boardResearch || unknownEffects > 0
    || rules.some(rule => rule.config && typeof rule.config === 'object' && !Array.isArray(rule.config)
      && rule.config.boardResearch) || await tx.agentTicketWork.count({ where: {
    agentId: trigger.agentId, status: { in: [...TICKET_WORK_LIVE_STATUSES] },
    boardResearchAuthorization: { not: Prisma.DbNull },
  } }) > 0
  if (serial && (await tx.agentTicketWork.count({ where: { agentId: trigger.agentId,
    status: { in: [...TICKET_WORK_LIVE_STATUSES] } } }) > 0
    || unknownEffects > 0
    || await tx.run.count({ where: { agentId: trigger.agentId, ticketWorkId: { not: null },
      status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] } } }) > 0)) {
    return { outcome: 'refused', reason: 'research_owned' }
  }
  if (trigger.config.boardResearch && !trigger.boardResearchSponsor) {
    return { outcome: 'refused', reason: 'agent_origin' }
  }
  // Where the ticket is now, under the lock its moves' teardown takes: a
  // ticket moved out again before this job ran starts nothing.
  const columnId = await lockTicketColumn(tx, task.id)
  const current = await tx.task.findUnique({
    where: { id: task.id }, select: {
      assigneeAgentId: true, assignmentTriggerIds: true, typeId: true, assignmentRevision: true,
      projectId: true, boardId: true,
      externalLink: { select: { localAgentAssignment: true, remoteAssigneeExternalId: true } },
    },
  })
  const confirmed = event.eventType === 'work_start_confirmed'
  const approval = confirmed ? await confirmedStartCurrent(tx, input) : null
  if ((confirmed && !approval)
    || (trigger.config.admission === 'assignment_and_column' && !await combinedStartCurrent(tx, input, columnId))) {
    return { outcome: 'refused', reason: 'no_longer_applies' }
  }
  const assignmentStart = event.eventType === 'assigned' || event.eventType === 'work_start_confirmed'
  if (assignmentStart) {
    const row = await tx.taskEvent.findUnique({ where: { id: event.id }, select: { payload: true } })
    const payload = row?.payload as {
      assignmentRevision?: number
      sourceLocalAssignment?: boolean
      sourceAssigneeExternalId?: string | null
    } | null
    if ((payload?.assignmentRevision ?? 0) !== current?.assignmentRevision
      || !current || (await resolveTaskHomeBoard(tx, current))?.id !== trigger.config.boardId) {
      return { outcome: 'refused', reason: 'no_longer_applies' }
    }
    if (payload?.sourceLocalAssignment === true
      && (!current?.externalLink?.localAgentAssignment
        || current.externalLink.remoteAssigneeExternalId !== payload.sourceAssigneeExternalId)) {
      return { outcome: 'refused', reason: 'no_longer_applies' }
    }
  }
  const binding = current?.assignmentTriggerIds
  const matchesBinding = Array.isArray(binding) ? binding.includes(trigger.id) : active.createdAt <= event.createdAt
  const assigned = (matchesBinding && trigger.config.onAssignment
    || (confirmed && trigger.config.admission === 'manual')) && current?.assigneeAgentId === trigger.agentId
    && (assignmentStart || (event.eventType === 'created' && current.assignmentRevision === 0))
  // A delayed assignment must never start the former assignee, even when
  // the ticket also happens to be in that trigger's pickup column.
  if ((assignmentStart && !assigned)
    || (current?.assigneeAgentId && current.assigneeAgentId !== trigger.agentId)) {
    return { outcome: 'refused', reason: 'no_longer_applies' }
  }
  if (!assigned && !inColumns(columnId, trigger.config.pickup?.columnIds ?? [])) {
    return { outcome: 'refused', reason: 'left_pickup_column' }
  }
  if (trigger.config.typeIds.length > 0
    && (!current?.typeId || !trigger.config.typeIds.includes(current.typeId))) {
    return { outcome: 'refused', reason: 'no_longer_applies' }
  }
  const columns = await tx.boardColumn.findMany({
    where: { boardId: trigger.config.boardId }, select: { id: true, category: true },
  })
  if (inColumns(columnId, endColumnIds(trigger.config, columns))) {
    return { outcome: 'refused', reason: 'no_longer_applies' }
  }
  await consumeTicketWorkOwner(tx, trigger, task.projectId)
  await trigger.boardResearchSponsor?.consume(tx, {})
  const privateChannelId = await privateTicketWorkTarget(tx, trigger, task.id)
  const channelId = privateChannelId ?? await assertTargetChannel(tx, trigger)
  const live = await tx.agentTicketWork.count({
    where: { taskId: task.id, status: { in: [...TICKET_WORK_LIVE_STATUSES] } },
  })
  // A second pickup raced this one to the same ticket: its record is the work.
  if (live > 0) return { outcome: 'refused', reason: 'no_longer_applies' }
  const ticket = await tx.task.findUniqueOrThrow({
    where: { id: task.id },
    select: { title: true, externalLink: { select: { externalKey: true } } },
  })
  const thread = await ensureTicketWorkThread(tx, {
    triggerId: trigger.id,
    taskId: task.id,
    agentId: trigger.agentId,
    channelId,
    // The home thread list does not carry the ticket's disclosure basis.
    title: privateChannelId ? 'Private ticket work' : ticketWorkThreadTitle(ticket),
  })
  const work = await tx.agentTicketWork.create({
    data: {
      organizationId: trigger.organizationId,
      ownerOrigin: trigger.ownerOrigin as Prisma.InputJsonValue | undefined,
      boardResearchAuthorization: trigger.boardResearchSponsor?.authorization as unknown as
        Prisma.InputJsonValue | undefined,
      triggerId: trigger.id,
      agentId: trigger.agentId,
      taskId: task.id,
      projectId: task.projectId,
      threadId: thread.id,
      pendingStartApproval: approval || undefined,
      startedByUserId: input.startedByUserId,
      startedByEventId: event.kind === 'thread_message' ? null : event.id,
      status: 'active',
      clockStartedAt: new Date(),
    },
    select: { id: true, taskId: true, triggerId: true, agentId: true },
  })
  const ref = { id: work.id, taskId: task.id, projectId: task.projectId, threadId: thread.id }
  const described = await describeWakeEvent(tx, {
    ownerOrigin: trigger.ownerOrigin, ownerPeople: trigger.ownerPeople,
    organizationId: trigger.organizationId,
    projectId: task.projectId,
    taskId: task.id,
    reason: 'pickup',
    source: event.described ? { kind: 'described', ...event.described } : { kind: 'task_event', taskEventId: event.id },
    at: event.createdAt,
    untrusted: false,
    machineLess: false,
  })
  await recordTicketWorkActivity(tx, {
    by: event.by ?? input.startedByUserId, eventType: 'work_started', reason: null, status: 'active', work,
  })
  await queueTicketWorkRun(tx, { work: ref, trigger, event: described, deliveryId: input.deliveryId })
  // The person whose own assignment or move started it hears from the agent in
  // their conversation with it. Only queued here: opening that conversation
  // can lose a unique-key race, which would abort this pickup's transaction.
  if (input.startedByUserId) {
    await enqueueQueueJob(tx, {
      topic: TICKET_WORK_STARTED_ACK_TOPIC,
      idempotencyKey: `ticket-work-started-ack:${work.id}`,
      payload: { organizationId: trigger.organizationId, workId: work.id },
    })
  }
  return { outcome: 'started', workId: work.id }
}

type WorkRow = {
  id: string
  taskId: string
  triggerId: string | null
  agentId: string
  projectId: string
  threadId: string
  status: string
  executorId: string | null
  policyId: string | null
  sessionIds: string[]
}

/**
 * A resume or an end, checked against where the ticket is now. A re-entry
 * resumes only while the ticket is still in a start-work column. An end wakes
 * the agent only for a record that has ended: a record the move's teardown
 * could not end (its trigger's config changed in between, say) is ended here
 * when the ticket still sits in an end column, and otherwise nothing is sent.
 */
const settleMoveAgainstColumn = async (
  tx: Prisma.TransactionClient,
  input: TicketWorkWakeInput & { work: WorkRow; live: boolean },
): Promise<TicketWorkSeamOutcome | null> => {
  if (!input.resumes && !input.machineLess) return null
  const columnId = await lockTicketColumn(tx, input.task.id)
  if (input.resumes) {
    if (input.work.status === 'parked' && input.trigger.config.admission === 'assignment_and_column'
      && !await combinedStartCurrent(tx, input, columnId)) return { outcome: 'refused', reason: 'no_longer_applies' }
    return inColumns(columnId, input.trigger.config.pickup?.columnIds ?? [])
      ? null
      : { outcome: 'refused', reason: 'left_pickup_column' }
  }
  if (!input.live) return null
  const columns = await tx.boardColumn.findMany({
    where: { boardId: input.trigger.config.boardId },
    select: { id: true, category: true },
  })
  const ends = endColumnIds(input.trigger.config, columns)
  if (!inColumns(columnId, ends)) return { outcome: 'refused', reason: 'no_longer_applies' }
  const done = columns.find((column) => column.id === columnId)?.category === 'done'
  await closeTicketWorkSessionsInTransaction(tx, [input.work], 'ticket_left_flow', null)
  await enqueueTicketWorkSweep(tx)
  await endTicketWork(tx, {
    work: input.work,
    status: done ? 'done' : 'cancelled',
    reason: 'left_flow',
    by: input.event.by ?? 'system',
    causeEventId: input.event.id,
  })
  return null
}

/** Where the kickoff reads what woke the record. */
const wakeSource = (event: TicketWorkWakeInput['event']): WakeEventSource => {
  if (event.kind === 'workflow' && event.described) return { kind: 'described', ...event.described }
  switch (event.kind) {
    case 'thread_message':
      return { kind: 'thread_message', messageId: event.id }
    case 'reminder':
      return { kind: 'reminder', reminderId: event.id }
    // A document change arrives already told, metadata only, by its
    // dispatcher; a session's turn as its machine reported it.
    case 'document':
    case 'session':
      if (event.described) return { kind: 'described', ...event.described }
      return { kind: 'task_event', taskEventId: event.id }
    default:
      return { kind: 'task_event', taskEventId: event.id }
  }
}

const wakeTicketWork = async (
  tx: Prisma.TransactionClient,
  input: TicketWorkWakeInput,
): Promise<TicketWorkSeamOutcome> => {
  const { trigger, event } = input
  const work = await tx.agentTicketWork.findFirst({
    where: { id: input.workId, triggerId: trigger.id, taskId: input.task.id },
    select: {
      id: true, taskId: true, triggerId: true, agentId: true, projectId: true, threadId: true, status: true,
      executorId: true, policyId: true, sessionIds: true,
    },
  })
  const live = work !== null && (TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(work.status)
  // Only the end wake reaches a record that has ended.
  if (!work || (!live && !input.machineLess)) return { outcome: 'refused', reason: 'no_longer_applies' }
  // Every lock before any write, in the one order ticket work takes them:
  // the ticket, then the thread's run slot,
  // then the policy rows the wake reads, shared â€” so a suspension or an end
  // waits for a resume that read its policy live (T5) â€” then the record: the
  // order a pickup, a reminder's claim and a quiet wake's claim take them too,
  // so no two of them can wait on each other.
  await lockTicketForWork(tx, input.task.id)
  const privateAgent = await tx.agent.findUnique({ where: { id: work.agentId }, select: { visibility: true } })
  if (privateAgent?.visibility === 'private') {
    const current = await tx.agentTicketWork.findUnique({ where: { id: work.id }, select: { status: true } })
    if (!current || !(TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(current.status)) {
      return { outcome: 'refused', reason: 'no_longer_applies' }
    }
  }
  await lockThreadRunSlot(tx, { agentId: work.agentId, threadId: work.threadId })
  if (live) await lockTicketWorkPoliciesInTransaction(tx, { policyId: work.policyId, triggerId: work.triggerId })
  const settled = await settleMoveAgainstColumn(tx, { ...input, work, live })
  if (settled) return settled
  await consumeTicketWorkOwner(tx, trigger, work.projectId, work.id)
  if (!await privateTicketWorkTarget(tx, trigger, work.taskId)) await assertTargetChannel(tx, trigger)
  // A description change is told as a diff against what this agent last saw.
  const detailSeen = event.eventType === 'detail_edited' ? await loadDetailSeen(tx, work) : undefined
  const told = await describeWakeEvent(tx, {
    ownerOrigin: trigger.ownerOrigin, ownerPeople: trigger.ownerPeople,
    detailSeen,
    organizationId: trigger.organizationId,
    projectId: work.projectId,
    taskId: work.taskId,
    reason: input.reason,
    source: wakeSource(event),
    at: event.createdAt,
    untrusted: input.untrusted,
    machineLess: input.machineLess,
  })
  // A session wake names its turn and delivery on the kickoff: a wait that reads the turn withdraws it.
  const described = event.session ? { ...told, session: { ...event.session, deliveryId: input.deliveryId } } : told
  // A person's move back into the flow resumes historical parked work.
  const resumed = input.resumes && work.status === 'parked'
  // A person's comment, message or move is the answer to any open question:
  // it closes, and the hours clock runs again. A reminder, a quiet wake, a
  // connected board's event, an edit to one of the ticket's documents and a
  // coding session's turn answer nothing (docs/standards/document-triggers.md).
  const personEvent = live && !input.untrusted && !input.machineLess
    && event.kind !== 'reminder' && event.kind !== 'document' && event.kind !== 'session' && event.kind !== 'workflow'
  if (personEvent) await closeTicketWorkQuestion(tx, work.id)
  if (resumed) {
    await tx.agentTicketWork.update({ where: { id: work.id }, data: { status: 'active', stateReason: null } })
    await recordTicketWorkActivity(tx, {
      by: event.by, eventType: 'work_resumed', reason: null, status: 'active', work,
    })
  }
  const queued = await queueTicketWorkRun(tx, { work, trigger, event: described, deliveryId: input.deliveryId,
    deliveryTriggerId: input.deliveryTriggerId })
  // A closed or suspended Goal cannot take a kickoff, including the final move.
  if (queued.kind === 'suppressed') return { outcome: 'refused', reason: 'no_longer_applies' }
  return { outcome: 'woken', workId: work.id }
}

export const createTicketWorkSeam = (
  prisma: PrismaClient, humanAuthorityAdmission?: HumanAuthorityAdmission,
): TicketWorkSeam => ({
  prepare: input => prepareTicketWorkOwner(prisma, input, humanAuthorityAdmission)
    .catch(error => ({ ...input.trigger, ownerPreparationError: error })),
  startTicketWork: (tx, input) => startTicketWork(tx, input),
  wakeTicketWork: (tx, input) => wakeTicketWork(tx, input),
})

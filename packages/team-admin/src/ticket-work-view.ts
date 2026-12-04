import type { PrismaClient } from '@prisma/client'
import type { z } from 'zod'
import {
  BOARD_TASK_LIMIT,
  parseAgentId,
  parseChannelId,
  parseTaskId,
  parseThreadId,
  standingPolicyRefusalSentence,
  TICKET_WORK_ACTIVITY_EVENT_TYPES,
  TICKET_WORK_LIVE_STATUSES,
  TICKET_WORK_NOTICE_SKIP_REASONS,
  TicketChangedStoredConfigSchema,
  TicketTriggerBindingRefusalPayloadSchema,
  TicketTriggerDeliveryPayloadSchema,
  TicketWorkActivityPayloadSchema,
  TicketWorkStateReasonSchema,
  TicketWorkStatusSchema,
  TicketWorkWakeReasonSchema,
  ticketWorkThreadMessageOutcome,
  type BoardRecord,
  type BoardTicketWorkRecord,
  type TaskTicketWorkRecord,
  type TicketWorkChipRecord,
  type TicketWorkHistoryEntry,
  type TicketWorkSkipNotice,
  type TicketWorkStatus,
  type TicketWorkThreadGate,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import type { LiveEntitlements } from '@nessie/runtime'

import { assignmentRule, inactiveRuleStatus } from './ticket-assignment-rule-view.js'
import { canReadPrivateTicketWorkThread } from './ticket-work-thread-read.js'
import { ticketInWorkFlow } from './ticket-work-lock.js'
import { readTicketActorDisplay, type TicketPersonNames } from './ticket-actor-display.js'
import { buildViewerThreadWhere } from './agent-conversations.js'
import { boardFilterWhere, boardTaskPoolWhere, resolveTaskHomeBoard } from './board-placement.js'
import { canMemberEditProjectBoards } from './resource-authority.js'
import { canPostInTicketWorkThread, findTicketWorkThread, ticketWorkThreadTitle } from './ticket-work-thread.js'

/**
 * The reads behind what the project sees of a ticket's work
 * (docs/standards/ticket-work.md → "What the project sees"): the ticket
 * dialog's chip, the board's column badges and card dots, and whether a work
 * thread's reader may write in it.
 *
 * The callers gate on the ticket's or the board's own read rule first; these
 * never widen it. None of them names a machine, and a work thread is linked
 * only for a viewer who may open it.
 */

type WorkViewer = { organizationId: string; teamId: string; viewerUserId?: string; personNames?: TicketPersonNames }

const actorDisplays = (prisma: PrismaClient, input: WorkViewer, agentIds: readonly string[]) =>
  readTicketActorDisplay(prisma, { organizationId: input.organizationId, teamId: input.teamId,
    viewerUserId: input.viewerUserId ?? null, agentIds, personNames: input.personNames ?? (async () => new Map()) })

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

/** How many of a ticket's triggers the chip names at once. */
const CHIP_RECORD_LIMIT = 3

/** A stored vocabulary value, or null: a CHECK holds the column, so null means unset. */
const nullableReason = <T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> | null => {
  if (value === null || value === undefined) return null
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const byLiveThenNewest = (
  left: { status: string; startedAt: Date },
  right: { status: string; startedAt: Date },
): number => {
  const live = Number(LIVE.has(right.status)) - Number(LIVE.has(left.status))
  return live !== 0 ? live : right.startedAt.getTime() - left.startedAt.getTime()
}

/**
 * Why each record's latest wake ran with no machine, when the standing
 * binder refused it: its skipped `binding` delivery, if one is no older
 * than that wake. The sentence never names the machine.
 */
const loadMachineRefusals = async (
  prisma: PrismaClient,
  records: ReadonlyArray<{
    id: string; lastWakeAt: Date | null; startedAt: Date; status: string; triggerId: string | null
  }>,
): Promise<Map<string, NonNullable<TicketWorkChipRecord['machineRefusal']>>> => {
  const refusals = new Map<string, NonNullable<TicketWorkChipRecord['machineRefusal']>>()
  for (const record of records) {
    if (!record.triggerId || !LIVE.has(record.status)) continue
    const delivery = await prisma.agentTriggerDelivery.findFirst({
      where: {
        createdAt: { gte: record.lastWakeAt ?? record.startedAt },
        payload: { path: ['workId'], equals: record.id },
        source: 'binding',
        triggerId: record.triggerId,
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, payload: true },
    })
    const refusal = TicketTriggerBindingRefusalPayloadSchema.safeParse(delivery?.payload)
    if (delivery && refusal.success) {
      refusals.set(record.id, {
        at: delivery.createdAt.toISOString(),
        reason: refusal.data.reason,
        sentence: standingPolicyRefusalSentence(refusal.data.reason),
      })
    }
  }
  return refusals
}

/**
 * The newest skip the ticket's readers should know about, if nothing newer
 * happened under the same trigger: "moved by an agent, so work did not start"
 * belongs on the ticket that did not start, and "moved back by an agent, so
 * work did not resume" on the ticket whose parked work stayed parked.
 */
const loadLastSkip = async (
  prisma: PrismaClient,
  input: WorkViewer & {
    taskId: string; projectId: string; newestByTrigger: Map<string, Date>
    typeId: string | null; assigneeAgentId: string | null; offerAssignment: boolean
  },
): Promise<TicketWorkSkipNotice | null> => {
  const deliveries = await prisma.agentTriggerDelivery.findMany({
    where: {
      status: { in: ['skipped', 'failed'] },
      source: { in: ['pickup', 'follow'] },
      trigger: { type: 'ticket_changed', scopeProjectId: input.projectId },
      payload: { path: ['taskId'], equals: input.taskId },
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: {
      createdAt: true,
      payload: true,
      source: true,
      status: true,
      triggerId: true,
      trigger: { select: { agent: { select: { id: true, name: true } }, status: true, enabled: true,
        config: true, scopeBoardId: true } },
    },
  })
  const actors = await actorDisplays(prisma, input,
    deliveries.flatMap((row) => row.trigger.agent ? [row.trigger.agent.id] : []))
  const notice = new Set<string>(TICKET_WORK_NOTICE_SKIP_REASONS)
  for (const delivery of deliveries) {
    if (!delivery.trigger.agent || actors.get(delivery.trigger.agent.id)?.kind !== 'agent') continue
    const payload = TicketTriggerDeliveryPayloadSchema.safeParse(delivery.payload)
    if (!payload.success) continue
    // A pickup that failed and switched its trigger off (its health) is said
    // too: the move may already have assigned the agent, and started nothing.
    if (delivery.status === 'failed') {
      const unhealthy = delivery.trigger.status === 'error' || delivery.trigger.status === 'needs_reauthorization'
      if (delivery.source !== 'pickup' || !unhealthy) continue
      const newer = input.newestByTrigger.get(delivery.triggerId)
      if (newer && newer >= delivery.createdAt) return null
      return {
        triggerId: delivery.triggerId,
        agentName: delivery.trigger.agent?.name ?? 'The agent',
        reason: 'trigger_failed',
        reentry: false,
        at: delivery.createdAt.toISOString(),
      }
    }
    if (!payload.data.skipReason || !notice.has(payload.data.skipReason)) continue
    // A follow skip is a notice only when it refused a re-entry; any other is
    // bookkeeping the Triggers page shows its owner.
    const reentry = payload.data.reentry === true
    if (delivery.source === 'follow' && !reentry) continue
    const newer = input.newestByTrigger.get(delivery.triggerId)
    if (newer && newer >= delivery.createdAt) return null
    const { agent, scopeBoardId } = delivery.trigger
    const config = TicketChangedStoredConfigSchema.safeParse(delivery.trigger.config)
    const canAssign = input.offerAssignment && delivery.source === 'pickup' && !reentry
      && ['token_origin', 'agent_origin', 'source_origin', 'system_origin'].includes(payload.data.skipReason)
      && delivery.trigger.enabled && delivery.trigger.status === 'active' && input.assigneeAgentId !== agent.id
      && scopeBoardId && config.success && config.data.onAssignment
      && (!config.data.typeIds.length || (input.typeId !== null && config.data.typeIds.includes(input.typeId)))
      && await ticketInWorkFlow(prisma, { boardId: scopeBoardId, config: config.data, taskId: input.taskId })
    return {
      triggerId: delivery.triggerId,
      agentName: delivery.trigger.agent?.name ?? 'The agent',
      ...(canAssign && { assignmentAgentId: parseAgentId(agent.id) }),
      reason: payload.data.skipReason,
      reentry,
      at: delivery.createdAt.toISOString(),
    }
  }
  return null
}

/** How many `work_*` rows the chip's history lists. */
const HISTORY_LIMIT = 12

/**
 * The ticket's `work_*` activity, newest first: each start, park, resume and
 * end, with its reason and who caused it — a person by name, an agent by its
 * name, or nobody when the platform acted on its own.
 */
const loadWorkHistory = async (
  prisma: PrismaClient, taskId: string, input: WorkViewer,
): Promise<TicketWorkHistoryEntry[]> => {
  const rows = await prisma.taskEvent.findMany({
    where: { taskId, eventType: { in: [...TICKET_WORK_ACTIVITY_EVENT_TYPES] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: HISTORY_LIMIT,
    select: { id: true, eventType: true, payload: true, createdAt: true },
  })
  const parsed = rows.flatMap((row) => {
    const payload = TicketWorkActivityPayloadSchema.safeParse(row.payload)
    const eventType = TICKET_WORK_ACTIVITY_EVENT_TYPES.find((type) => type === row.eventType)
    return payload.success && eventType ? [{ row, eventType, payload: payload.data }] : []
  })
  const agentIds = new Set(parsed.map(({ payload }) => payload.agentId))
  const userIds = new Set<string>()
  for (const { payload } of parsed) {
    if (payload.by?.startsWith('agent:')) agentIds.add(payload.by.slice('agent:'.length))
    else if (payload.by && !payload.by.includes(':')) userIds.add(payload.by)
  }
  const actors = await actorDisplays(prisma, input, [...agentIds])
  const userName = input.personNames ? await input.personNames([...userIds]) : new Map<string, string>()
  return parsed.flatMap(({ row, eventType, payload }) => {
    const actor = actors.get(payload.agentId)
    if (!actor || actor.kind === 'unavailable') return []
    const byActor = payload.by?.startsWith('agent:') ? actors.get(payload.by.slice('agent:'.length)) : undefined
    const byName = byActor?.kind === 'agent' ? byActor.name
      : byActor?.kind === 'delegated' ? byActor.owner.name
        : payload.by?.startsWith('source:') ? 'The connected board'
          : payload.by && !payload.by.includes(':') ? userName.get(payload.by) ?? null : null
    return [{
      id: row.id, eventType,
      agentName: actor.kind === 'agent' ? actor.name : actor.owner.name ?? '',
      ...(actor.kind === 'delegated' ? { delegatedOwner: actor.owner } : {}),
      status: payload.status, reason: actor.kind === 'delegated' ? null : payload.reason,
      ...(actor.kind === 'agent' && payload.previousReason ? { previousReason: payload.previousReason } : {}),
      byName,
      ...(byActor?.kind === 'delegated' ? { byDelegatedOwner: byActor.owner } : {}),
      at: row.createdAt.toISOString(),
    }]
  })
}

/** `GET /api/tasks/:taskId/work`, for a viewer the caller already let read the ticket. */
export const loadTaskTicketWork = async (
  prisma: PrismaClient,
  input: {
    taskId: string
    organizationId: string
    teamId: string
    viewerUserId: string
    isOrganizationAdmin?: boolean
    liveEntitlements?: LiveEntitlements
    personNames?: TicketPersonNames
  },
): Promise<TaskTicketWorkRecord> => {
  const task = await prisma.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId },
    select: {
      projectId: true, boardId: true, assigneeAgentId: true, assignmentTriggerIds: true,
      typeId: true, createdAt: true, archivedAt: true,
      agentWork: { where: { status: { in: [...TICKET_WORK_LIVE_STATUSES] } }, take: 1, select: { id: true } },
    },
  })
  if (!task) return { records: [], lastSkip: null, history: [], viewerCanEditBoard: false }
  const viewerCanEditBoard = task.projectId
    ? await canMemberEditProjectBoards(prisma, {
        organizationId: input.organizationId,
        userId: input.viewerUserId,
        projectId: task.projectId,
        teamId: input.teamId,
        liveEntitlements: input.liveEntitlements,
        ...(input.isOrganizationAdmin !== undefined ? { isOrganizationAdmin: input.isOrganizationAdmin } : {}),
      })
    : false
  const rows = await prisma.agentTicketWork.findMany({
    where: { taskId: input.taskId, organizationId: input.organizationId },
    orderBy: { startedAt: 'desc' },
    take: 20,
    select: {
      agent: { select: { id: true, name: true } },
      endedAt: true,
      id: true,
      lastWakeAt: true,
      lastWakeReason: true,
      queuePosition: true,
      startedAt: true,
      startedBy: { select: { id: true } },
      stateReason: true,
      status: true,
      thread: { select: { channelId: true, id: true } },
      trigger: { select: { config: true } },
      triggerId: true,
      wakeCount: true, goalMetadata: true,
      awaitingAnswerAt: true,
      executor: { select: { lastSeenAt: true } },
      reminders: {
        where: { status: 'pending' },
        orderBy: { dueAt: 'asc' },
        take: 1,
        select: { id: true, dueAt: true, note: true },
      },
    },
  })
  // The newest record of each trigger: a ticket worked twice is one chip.
  const newest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    const key = row.triggerId ?? row.id
    if (!newest.has(key)) newest.set(key, row)
  }
  const board = task.assigneeAgentId ? await resolveTaskHomeBoard(prisma, task) : null
  const binding = Array.isArray(task.assignmentTriggerIds) ? task.assignmentTriggerIds : null
  const lastAssignment = board && binding === null ? await prisma.taskEvent.findFirst({
    where: { taskId: input.taskId, eventType: { in: ['assigned', 'unassigned'] } },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  }) : null
  const assignmentTriggers = board && task.assigneeAgentId ? await prisma.agentTrigger.findMany({
    where: {
      agentId: task.assigneeAgentId, scopeBoardId: board.id, type: 'ticket_changed',
      ...(binding ? { id: { in: binding.filter((id): id is string => typeof id === 'string') } }
        : { createdAt: { lte: lastAssignment?.createdAt ?? task.createdAt },
          OR: [{ retiredAt: null }, { retiredAt: { gt: lastAssignment?.createdAt ?? task.createdAt } }] }),
    },
    select: { id: true, name: true, config: true, enabled: true, status: true, retiredAt: true },
    orderBy: { createdAt: 'asc' },
  }) : []
  const actors = await actorDisplays(prisma, input,
    [...rows.map((row) => row.agent.id), ...(task.assigneeAgentId ? [task.assigneeAgentId] : [])])
  const assignee = task.assigneeAgentId ? actors.get(task.assigneeAgentId) : null
  const matchingTriggers = assignee?.kind === 'agent'
    ? assignmentTriggers.flatMap((trigger) => assignmentRule(trigger, assignee.name, task.typeId, binding !== null))
    : []
  const inactiveAssignmentTriggers = matchingTriggers.filter((trigger) => !trigger.active)
  const startableAssignmentTriggers = viewerCanEditBoard && !rows.some((row) => LIVE.has(row.status))
    ? matchingTriggers.filter((trigger) => trigger.active && !trigger.research) : []
  const selected = [...newest.values()].sort(byLiveThenNewest).slice(0, CHIP_RECORD_LIMIT)
  const delegated = selected.flatMap((row) => {
    const actor = actors.get(row.agent.id)
    return actor?.kind === 'delegated' ? [{ owner: actor.owner, status: TicketWorkStatusSchema.parse(row.status) }] : []
  })
  const picked = selected.filter((row) => actors.get(row.agent.id)?.kind === 'agent')
  const startedNames = input.personNames
    ? await input.personNames(picked.flatMap((row) => row.startedBy ? [row.startedBy.id] : []))
    : new Map<string, string>()
  const openable = new Set((await prisma.thread.findMany({
    where: {
      id: { in: picked.map((row) => row.thread.id) },
      ...buildViewerThreadWhere(input.viewerUserId, input.organizationId, input.teamId),
    },
    select: { id: true },
  })).map((thread) => thread.id))

  const refusals = await loadMachineRefusals(prisma, picked)
  const records: TicketWorkChipRecord[] = picked.map((row) => ({
    id: row.id,
    goalEnabled: Boolean(row.goalMetadata),
    triggerId: row.triggerId,
    agent: { id: parseAgentId(row.agent.id), name: row.agent.name },
    status: TicketWorkStatusSchema.parse(row.status),
    stateReason: nullableReason(TicketWorkStateReasonSchema, row.stateReason),
    startedAt: row.startedAt.toISOString(),
    startedByName: row.startedBy ? startedNames.get(row.startedBy.id) ?? null : null,
    endedAt: row.endedAt?.toISOString() ?? null,
    lastWakeAt: row.lastWakeAt?.toISOString() ?? null,
    lastWakeReason: nullableReason(TicketWorkWakeReasonSchema, row.lastWakeReason),
    wakeCount: row.wakeCount,
    wakeLimit: null,
    thread: openable.has(row.thread.id)
      ? { id: parseThreadId(row.thread.id), channelId: parseChannelId(row.thread.channelId) }
      : null,
    queuePosition: row.status === 'queued' ? row.queuePosition : null,
    // When the machine it waits for was last heard from; the machine itself is never named here.
    machineOfflineSince: row.status === 'waiting_machine' && row.stateReason === 'machine_offline'
      ? row.executor?.lastSeenAt?.toISOString() ?? null
      : null,
    machineRefusal: refusals.get(row.id) ?? null,
    // Ended work cancels its reminders and answers nothing more.
    pendingReminder: LIVE.has(row.status) && row.reminders[0]
      ? { id: row.reminders[0].id, dueAt: row.reminders[0].dueAt.toISOString(), note: row.reminders[0].note }
      : null,
    awaitingAnswerAt: LIVE.has(row.status) ? row.awaitingAnswerAt?.toISOString() ?? null : null,
  }))

  const newestByTrigger = new Map<string, Date>()
  for (const row of rows) {
    if (!row.triggerId) continue
    const at = row.lastWakeAt && row.lastWakeAt > row.startedAt ? row.lastWakeAt : row.startedAt
    const known = newestByTrigger.get(row.triggerId)
    if (!known || at > known) newestByTrigger.set(row.triggerId, at)
  }
  const lastSkip = task.projectId
    ? await loadLastSkip(prisma, {
      ...input, ...task, projectId: task.projectId, newestByTrigger,
      offerAssignment: viewerCanEditBoard && !task.archivedAt && !task.agentWork.length,
    })
    : null
  const history = await loadWorkHistory(prisma, input.taskId, input)
  return { records, delegated, lastSkip, history, viewerCanEditBoard,
    ...(inactiveAssignmentTriggers.length ? { inactiveAssignmentTriggers } : {}),
    ...(board && assignee?.kind === 'agent' && matchingTriggers.length === 0 ? { noAssignmentTrigger: true } : {}),
    ...(startableAssignmentTriggers.length ? { startableAssignmentTriggers } : {}) }
}

/** The statuses a board card shows a dot for: live work, and work a limit stopped. */
const CARD_STATUSES = new Set<TicketWorkStatus>([...TICKET_WORK_LIVE_STATUSES, 'failed'])

/**
 * `GET /api/projects/:projectId/boards/:boardId/ticket-work`: the columns that
 * have a start-work trigger, including paused rules on this board, and the
 * project's cards whose newest work is live or stopped.
 */
export const loadBoardTicketWork = async (
  prisma: PrismaClient,
  input: WorkViewer & { board: BoardRecord; viewerCanCreateTriggers: boolean },
): Promise<BoardTicketWorkRecord> => {
  const [triggers, columns, newest] = await Promise.all([
    prisma.agentTrigger.findMany({
      where: {
        type: 'ticket_changed',
        scopeBoardId: input.board.id,
        agent: { organizationId: input.organizationId },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        agent: { select: { id: true, name: true } }, config: true, id: true, name: true,
        enabled: true, status: true, retiredAt: true, createdAt: true,
      },
    }),
    prisma.boardColumn.findMany({ where: { boardId: input.board.id }, select: { id: true } }),
    // One row per ticket: its newest record, whatever its status.
    prisma.agentTicketWork.findMany({
      where: { projectId: input.board.projectId, organizationId: input.organizationId },
      distinct: ['taskId'],
      orderBy: [{ taskId: 'asc' }, { startedAt: 'desc' }],
      select: {
        agent: { select: { id: true, name: true } },
        stateReason: true,
        status: true,
        taskId: true,
      },
    }),
  ])
  const actors = await actorDisplays(prisma, input,
    [...triggers.flatMap((row) => row.agent ? [row.agent.id] : []), ...newest.map((row) => row.agent.id)])
  const parsedRules = new Map(triggers.map(trigger =>
    [trigger.id, TicketChangedStoredConfigSchema.safeParse(trigger.config)] as const))
  const inactiveByAgent = new Map<string, (typeof triggers)[number][]>()
  for (const trigger of triggers) {
    if (!trigger.agent || actors.get(trigger.agent.id)?.kind !== 'agent'
      || (trigger.enabled && trigger.status === 'active' && !trigger.retiredAt)) continue
    const rules = inactiveByAgent.get(trigger.agent.id) ?? []
    rules.push(trigger)
    inactiveByAgent.set(trigger.agent.id, rules)
  }
  const assignmentTasks = inactiveByAgent.size ? await prisma.task.findMany({
    where: {
      organizationId: input.organizationId,
      projectId: input.board.projectId,
      AND: [boardTaskPoolWhere(input.board), boardFilterWhere(input.board.filter)],
      assigneeAgentId: { in: [...inactiveByAgent.keys()] },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: BOARD_TASK_LIMIT,
    select: {
      id: true, typeId: true, createdAt: true, assigneeAgentId: true, assignmentTriggerIds: true,
    },
  }) : []
  const legacyTaskIds = assignmentTasks.filter(task => !Array.isArray(task.assignmentTriggerIds)).map(task => task.id)
  const legacyAssignmentDates = legacyTaskIds.length ? await prisma.taskEvent.groupBy({
    by: ['taskId'],
    where: { taskId: { in: legacyTaskIds }, eventType: { in: ['assigned', 'unassigned'] } },
    _max: { createdAt: true },
  }) : []
  const assignmentDates = new Map(legacyAssignmentDates.map(row => [row.taskId, row._max.createdAt]))
  const inactiveAssignments = assignmentTasks.flatMap((task) => {
    const binding = Array.isArray(task.assignmentTriggerIds) ? task.assignmentTriggerIds : null
    const assignedAt = assignmentDates.get(task.id) ?? task.createdAt
    const rules = (inactiveByAgent.get(task.assigneeAgentId ?? '') ?? []).flatMap((trigger) => {
      const matched = binding ? binding.includes(trigger.id)
        : trigger.createdAt <= assignedAt && (!trigger.retiredAt || trigger.retiredAt > assignedAt)
      if (!matched || !trigger.agent) return []
      return assignmentRule(trigger, trigger.agent.name, task.typeId, binding !== null, parsedRules.get(trigger.id))
    }).map(({ id, name, removed, status }) => ({ id, name, removed, ...inactiveRuleStatus(status) }))
    return rules.length ? [{ taskId: task.id, rules }] : []
  })
  const delegatedCards = newest.flatMap((row) => {
    const actor = actors.get(row.agent.id)
    const status = TicketWorkStatusSchema.parse(row.status)
    return actor?.kind === 'delegated' && CARD_STATUSES.has(status)
      ? [{ taskId: parseTaskId(row.taskId), owner: actor.owner, status }] : []
  })
  const columnIds = new Set(columns.map((column) => column.id))
  const pickups = triggers.flatMap((trigger) => {
    const parsed = parsedRules.get(trigger.id)
    if (!trigger.agent || actors.get(trigger.agent.id)?.kind !== 'agent'
      || !parsed?.success || !parsed.data.pickup) return []
    const agent = trigger.agent
    return parsed.data.pickup.columnIds
      .filter((columnId) => columnIds.has(columnId))
      .map((columnId) => ({
        columnId,
        triggerId: trigger.id,
        ...(!trigger.enabled || trigger.status !== 'active' || trigger.retiredAt ? { inactive: true } : {}),
        ...(trigger.retiredAt ? { removed: true } : inactiveRuleStatus(trigger.status)),
        agentId: parseAgentId(agent.id),
        agentName: agent.name,
        ...(trigger.name ? { triggerName: trigger.name } : {}),
      }))
  })
  const cards = newest.flatMap((row) => {
    const status = TicketWorkStatusSchema.parse(row.status)
    if (!CARD_STATUSES.has(status) || actors.get(row.agent.id)?.kind !== 'agent') return []
    return [{
      taskId: parseTaskId(row.taskId),
      agentId: parseAgentId(row.agent.id),
      agentName: row.agent.name,
      status,
      stateReason: nullableReason(TicketWorkStateReasonSchema, row.stateReason),
    }]
  })
  return {
    pickups, cards, delegatedCards,
    ...(inactiveAssignments.length ? { inactiveAssignments } : {}),
    viewerCanCreateTriggers: input.viewerCanCreateTriggers,
  }
}

/**
 * `GET /api/threads/:threadId/ticket-work`. `undefined` when the viewer may
 * not open the thread at all (the route answers as for any unknown thread);
 * null for a thread that is not a work thread.
 */
export const loadTicketWorkThreadGate = async (
  prisma: PrismaClient,
  input: {
    threadId: string; organizationId: string; teamId: string; userId: string
    isOrganizationAdmin?: boolean; uoaIdentity?: UoaSessionIdentity
    /** The request's live entitlements, which a UOA-bound organisation's board check needs. */
    liveEntitlements?: LiveEntitlements
  },
): Promise<TicketWorkThreadGate | null | undefined> => {
  const visible = await prisma.thread.findFirst({
    where: { id: input.threadId, ...buildViewerThreadWhere(input.userId, input.organizationId, input.teamId) },
    select: { id: true },
  })
  if (!visible) return undefined
  const work = await findTicketWorkThread(prisma, input.threadId)
  if (!work || work.organizationId !== input.organizationId) return null
  const task = await prisma.task.findUnique({
    where: { id: work.taskId },
    select: { organizationId: true, projectId: true, externalLink: { select: { externalKey: true } }, title: true },
  })
  if (!await canReadPrivateTicketWorkThread(prisma, { ...input, work, task })) return undefined
  // The record a message would wake — the live one, else the newest — as the
  // dispatcher picks it (`ticketWorkThreadMessageOutcome`).
  const trigger = { select: { config: true, enabled: true, status: true } } as const
  const record = await prisma.agentTicketWork.findFirst({
    where: { threadId: input.threadId, status: { in: [...TICKET_WORK_LIVE_STATUSES] } },
    select: { status: true, trigger },
  }) ?? await prisma.agentTicketWork.findFirst({
    where: { threadId: input.threadId },
    orderBy: { startedAt: 'desc' },
    select: { status: true, trigger },
  })
  const config = TicketChangedStoredConfigSchema.safeParse(record?.trigger?.config)
  return {
    taskId: parseTaskId(work.taskId),
    projectId: work.projectId,
    taskTitle: ticketWorkThreadTitle({ externalLink: task?.externalLink ?? null, title: task?.title ?? null }),
    viewerCanPost: await canPostInTicketWorkThread(prisma, {
      thread: work,
      userId: input.userId,
      ...(input.isOrganizationAdmin === undefined ? {} : { isOrganizationAdmin: input.isOrganizationAdmin }),
      ...(input.liveEntitlements ? { liveEntitlements: input.liveEntitlements } : {}),
    }),
    // A deleted trigger wakes nobody, the way a disabled one does not.
    messageOutcome: record?.trigger
      ? ticketWorkThreadMessageOutcome({
          workStatus: record.status,
          trigger: record.trigger,
          followKinds: config.success ? config.data.follow.kinds : null,
        })
      : record && LIVE.has(record.status) ? 'trigger_disabled' : 'work_ended',
  }
}

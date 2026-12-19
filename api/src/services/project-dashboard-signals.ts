import { Prisma, type PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import type {
  ProjectDashboardActionItem,
  ProjectDashboardCorrectionItem,
  ProjectDashboardPulseItem,
  ProjectDashboardPressureItem,
} from '@nessie/schemas'

const CLOSED_TASK_STATUSES = ['done', 'cancelled'] as const
const TERMINAL_DEV_THREAD_STATES = [
  'completed', 'done', 'failed', 'cancelled', 'archived', 'retired', 'withdrawn',
]

const clamp = (value: string | null | undefined, max: number, fallback: string): string => {
  const trimmed = (value ?? '').replace(/\s+/g, ' ').trim()
  if (!trimmed) return fallback
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const isFailedLiveVerification = (value: unknown): boolean => {
  const rec = asRecord(value)
  if (rec.outcome === 'failed') return true
  const latest = asRecord(rec.latest)
  return latest.outcome === 'failed'
}

export type ProjectDashboardSignalInputs = {
  projectId: string
  brokenTriggers: ReadonlyArray<{ id: string; name: string | null; status: string; healthReason: string | null }>
  waitingMachineWork: ReadonlyArray<{ taskId: string; taskTitle: string | null }>
  pendingApprovals: ReadonlyArray<{
    id: string
    action: string
    toolName: string | null
    channelId: string | null
    taskId: string | null
  }>
  activeDevThreads: ReadonlyArray<{
    id: string
    taskId: string
    title: string
    state: string
    waitingKind: string | null
    model: string | null
  }>
  failedVerificationTasks: ReadonlyArray<{ id: string; title: string }>
  reviewTasks: ReadonlyArray<{ id: string; title: string }>
  customerTasks: ReadonlyArray<{ id: string; title: string; priority: string }>
  sentryUntriagedTasks: ReadonlyArray<{ id: string; title: string; priority: string }>
  regressedThoughts: ReadonlyArray<{ id: string; content: string; metadata: unknown }>
}

export type ProjectDashboardSignalsResult = {
  needsAction: ProjectDashboardActionItem[]
  engineeringPulse: ProjectDashboardPulseItem[]
  pressure: ProjectDashboardPressureItem[]
  regressedCorrections: ProjectDashboardCorrectionItem[]
}

/**
 * Pure, testable derivation of the four actionable dashboard sections:
 * 1. Needs your action (broken triggers, offline-computer holds, pending approvals)
 * 2. Live engineering pulse (active coding sessions, failed live verifications, Review queue)
 * 3. Customer & production pressure (open Clients-linked tickets, unclaimed Sentry crash tickets)
 * 4. Repeated agent mistakes (regressed project corrections)
 */
export const buildProjectDashboardSignals = (
  input: ProjectDashboardSignalInputs,
): ProjectDashboardSignalsResult => {
  const { projectId } = input
  const taskHref = (taskId: string) => `/projects/${projectId}/board?task=${encodeURIComponent(taskId)}`

  const needsAction: ProjectDashboardActionItem[] = []
  for (const trigger of input.brokenTriggers) {
    needsAction.push({
      id: `trigger:${trigger.id}`,
      kind: 'trigger_health',
      tone: 'stopped',
      title: clamp(trigger.name, 160, 'Project automation'),
      detail: trigger.healthReason ?? trigger.status,
      href: `/admin/automations#trigger-${encodeURIComponent(trigger.id)}`,
    })
  }
  const seenWaitingTasks = new Set<string>()
  for (const work of input.waitingMachineWork) {
    if (seenWaitingTasks.has(work.taskId)) continue
    seenWaitingTasks.add(work.taskId)
    needsAction.push({
      id: `waiting:${work.taskId}`,
      kind: 'waiting_machine',
      tone: 'attention',
      title: clamp(work.taskTitle, 160, 'Ticket waiting for computer'),
      href: taskHref(work.taskId),
    })
  }
  for (const approval of input.pendingApprovals) {
    const label = approval.toolName || approval.action.replace(/[._]/g, ' ')
    needsAction.push({
      id: `approval:${approval.id}`,
      kind: 'approval',
      tone: 'attention',
      title: clamp(label, 160, 'Pending approval'),
      href: approval.taskId
        ? taskHref(approval.taskId)
        : approval.channelId
          ? `/channels/${encodeURIComponent(approval.channelId)}`
          : `/projects/${projectId}`,
    })
  }

  const engineeringPulse: ProjectDashboardPulseItem[] = []
  const seenPulseTasks = new Set<string>()
  for (const thread of input.activeDevThreads) {
    seenPulseTasks.add(thread.taskId)
    engineeringPulse.push({
      id: `session:${thread.id}`,
      kind: 'coding_session',
      title: clamp(thread.title, 160, 'Coding session'),
      state: thread.waitingKind ?? thread.state,
      ...(thread.model ? { model: clamp(thread.model, 100, thread.model) } : {}),
      href: taskHref(thread.taskId),
    })
  }
  for (const task of input.failedVerificationTasks) {
    engineeringPulse.push({
      id: `verify:${task.id}`,
      kind: 'failed_verification',
      title: clamp(task.title, 160, 'Failed live verification'),
      href: taskHref(task.id),
    })
  }
  for (const task of input.reviewTasks) {
    if (seenPulseTasks.has(task.id)) continue
    engineeringPulse.push({
      id: `review:${task.id}`,
      kind: 'awaiting_review',
      title: clamp(task.title, 160, 'Ticket in review'),
      href: taskHref(task.id),
    })
  }

  const pressure: ProjectDashboardPressureItem[] = []
  const seenPressureTasks = new Set<string>()
  for (const task of input.sentryUntriagedTasks) {
    if (seenPressureTasks.has(task.id)) continue
    seenPressureTasks.add(task.id)
    pressure.push({
      id: `sentry:${task.id}`,
      kind: 'sentry_crash',
      title: clamp(task.title, 160, 'Sentry crash ticket'),
      priority: task.priority,
      href: taskHref(task.id),
    })
  }
  for (const task of input.customerTasks) {
    if (seenPressureTasks.has(task.id)) continue
    seenPressureTasks.add(task.id)
    pressure.push({
      id: `customer:${task.id}`,
      kind: 'customer_ticket',
      title: clamp(task.title, 160, 'Customer-linked ticket'),
      priority: task.priority,
      href: taskHref(task.id),
    })
  }

  const regressedCorrections: ProjectDashboardCorrectionItem[] = []
  for (const thought of input.regressedThoughts) {
    const meta = asRecord(thought.metadata)
    if (meta.correction !== true || meta.status !== 'regressed') continue
    const recurrenceCount = typeof meta.recurrenceCount === 'number' && Number.isFinite(meta.recurrenceCount)
      ? Math.max(1, Math.floor(meta.recurrenceCount))
      : 1
    regressedCorrections.push({
      id: thought.id,
      rule: clamp(thought.content, 240, 'Repeated agent mistake'),
      recurrenceCount,
      href: `/projects/${projectId}/docs`,
    })
  }

  return {
    needsAction: needsAction.slice(0, 8),
    engineeringPulse: engineeringPulse.slice(0, 8),
    pressure: pressure.slice(0, 8),
    regressedCorrections: regressedCorrections.slice(0, 6),
  }
}

export const readProjectDashboardSignals = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string | null | undefined
    projectId: string
    userId?: string | null
  },
): Promise<ProjectDashboardSignalsResult> => {
  const { organizationId, teamId, projectId, userId } = input
  const hasTeam = isSelectedTeam(teamId)

  const [
    brokenTriggers,
    waitingWork,
    pendingApprovals,
    activeDevThreads,
    failedEvalRows,
    reviewTasks,
    customerLinks,
    sentryDeliveries,
    projectCorrectionThoughts,
  ] = await Promise.all([
    typeof prisma.agentTrigger?.findMany === 'function'
      ? prisma.agentTrigger.findMany({
        where: {
          scopeProjectId: projectId,
          retiredAt: null,
          status: { in: ['error', 'needs_reauthorization'] },
          agent: { organizationId, deletedAt: null },
        },
        select: { id: true, name: true, status: true, healthReason: true },
        orderBy: { updatedAt: 'desc' },
        take: 6,
      })
      : Promise.resolve([]),
    typeof prisma.agentTicketWork?.findMany === 'function'
      ? prisma.agentTicketWork.findMany({
        where: { organizationId, projectId, status: 'waiting_machine' },
        select: { taskId: true, task: { select: { title: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 6,
      })
      : Promise.resolve([]),
    typeof prisma.approvalRequest?.findMany === 'function'
      ? prisma.approvalRequest.findMany({
        where: {
          organizationId,
          projectId,
          status: 'pending',
          ...(userId
            ? { OR: [{ requiredApproverUserId: null }, { requiredApproverUserId: userId }] }
            : { requiredApproverUserId: null }),
        },
        select: { id: true, action: true, toolName: true, channelId: true, taskId: true },
        orderBy: { createdAt: 'desc' },
        take: 6,
      })
      : Promise.resolve([]),
    hasTeam && typeof prisma.devThreadLink?.findMany === 'function'
      ? prisma.devThreadLink.findMany({
        where: {
          organizationId,
          teamId,
          projectId,
          state: { notIn: TERMINAL_DEV_THREAD_STATES },
        },
        select: { id: true, taskId: true, title: true, state: true, waitingKind: true, model: true },
        orderBy: { updatedAt: 'desc' },
        take: 6,
      })
      : Promise.resolve([]),
    typeof prisma.taskEval?.findMany === 'function'
      ? prisma.taskEval.findMany({
        where: {
          organizationId,
          liveVerification: { not: Prisma.AnyNull },
          task: { projectId, archivedAt: null, status: { notIn: [...CLOSED_TASK_STATUSES] } },
        },
        select: { liveVerification: true, task: { select: { id: true, title: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 24,
      })
      : Promise.resolve([]),
    typeof prisma.task?.findMany === 'function'
      ? prisma.task.findMany({
        where: { organizationId, projectId, archivedAt: null, status: 'review' },
        select: { id: true, title: true },
        orderBy: { updatedAt: 'desc' },
        take: 6,
      })
      : Promise.resolve([]),
    typeof prisma.commsConversationTicket?.findMany === 'function'
      ? prisma.commsConversationTicket.findMany({
        where: {
          organizationId,
          taskId: { not: null },
          task: { projectId, archivedAt: null, status: { notIn: [...CLOSED_TASK_STATUSES] } },
        },
        select: { task: { select: { id: true, title: true, priority: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      })
      : Promise.resolve([]),
    typeof prisma.agentTriggerDelivery?.findMany === 'function'
      ? prisma.agentTriggerDelivery.findMany({
        where: {
          source: 'sentry:issue',
          trigger: { scopeProjectId: projectId, agent: { organizationId, deletedAt: null } },
        },
        select: { payload: true },
        orderBy: { createdAt: 'desc' },
        take: 40,
      })
      : Promise.resolve([]),
    typeof prisma.thought?.findMany === 'function'
      ? prisma.thought.findMany({
        where: {
          organizationId,
          audienceType: 'project',
          audienceId: projectId,
          deletedAt: null,
          privateToAgentId: null,
          visibility: { not: 'private' },
          memoryType: 'procedural',
          memoryCategory: 'constraint',
          disclosureSources: { none: {} },
        },
        select: { id: true, content: true, metadata: true },
        orderBy: { updatedAt: 'desc' },
        take: 30,
      })
      : Promise.resolve([]),
  ])

  const sentryTicketIds = [...new Set(
    sentryDeliveries
      .map((row) => asRecord(row.payload).ticketId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )]

  const sentryUntriagedTasks = sentryTicketIds.length > 0 && typeof prisma.task?.findMany === 'function'
    ? await prisma.task.findMany({
      where: {
        organizationId,
        projectId,
        id: { in: sentryTicketIds },
        archivedAt: null,
        status: 'inbox',
        assigneeUserId: null,
      },
      select: { id: true, title: true, priority: true },
      orderBy: { updatedAt: 'desc' },
      take: 6,
    })
    : []

  const failedVerificationMap = new Map<string, { id: string; title: string }>()
  for (const row of failedEvalRows) {
    if (!isFailedLiveVerification(row.liveVerification)) continue
    failedVerificationMap.set(row.task.id, row.task)
  }

  return buildProjectDashboardSignals({
    projectId,
    brokenTriggers,
    waitingMachineWork: waitingWork.map((row) => ({ taskId: row.taskId, taskTitle: row.task?.title ?? null })),
    pendingApprovals,
    activeDevThreads,
    failedVerificationTasks: [...failedVerificationMap.values()],
    reviewTasks,
    customerTasks: customerLinks.flatMap((row) => (row.task ? [row.task] : [])),
    sentryUntriagedTasks,
    regressedThoughts: projectCorrectionThoughts,
  })
}

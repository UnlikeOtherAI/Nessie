import { Prisma, type PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import { liveDevThreadStates } from '@nessie/executor-manage'
import {
  LiveVerificationProofSchema,
  readSentryWebhookSettings,
  type AuthorizedActionContext,
  type ProjectDashboardActionItem,
  type ProjectDashboardCorrectionItem,
  type ProjectDashboardPulseItem,
  type ProjectDashboardPressureItem,
} from '@nessie/schemas'
import { approvalDecisionRefusal } from './approval-eligibility.js'
import { approvalVisibilityWhere } from './approval-visibility.js'
import { filterReadableRunDerivedIds } from './run-derived-read.js'

const CLOSED_TASK_STATUSES = ['done', 'cancelled'] as const

const clamp = (value: string | null | undefined, max: number, fallback: string): string => {
  const trimmed = (value ?? '').replace(/\s+/g, ' ').trim()
  if (!trimmed) return fallback
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const readInt = (record: Record<string, unknown>, key: string): number => {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

const readNotes = (record: Record<string, unknown>, key: string): string | null => {
  const raw = record[key]
  if (typeof raw !== 'string') return null
  const trimmed = raw.replace(/\s+/g, ' ').trim()
  return trimmed ? (trimmed.length <= 280 ? trimmed : `${trimmed.slice(0, 279)}…`) : null
}

export const isFailedTaskLiveVerification = (
  task: { liveVerification: unknown; liveVerificationRevision: number },
  projectTargetRevision: number,
): boolean => {
  const proof = LiveVerificationProofSchema.safeParse(task.liveVerification).data
  if (!proof) return false
  return proof.targetRevision === projectTargetRevision
    && proof.evalRevision === task.liveVerificationRevision
    && proof.state === 'failed'
}

export const isProjectSentryWebhookTrigger = (config: unknown, projectId: string): boolean => {
  try {
    return readSentryWebhookSettings(config)?.projectId === projectId
  } catch {
    return false
  }
}

export type ProjectDashboardSignalInputs = {
  projectId: string
  brokenTriggers: ReadonlyArray<{ id: string; name: string | null; status: string; healthReason: string | null }>
  waitingMachineWork: ReadonlyArray<{ taskId: string; taskTitle: string | null }>
  pendingApprovals: ReadonlyArray<{
    id: string
    action: string
    toolName: string | null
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
  sentryOpenTasks: ReadonlyArray<{ id: string; title: string; priority: string }>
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
 * 1. Needs your action (broken triggers, offline-computer holds, actionable approvals)
 * 2. Live engineering pulse (live coding sessions, failed live verifications, Review queue)
 * 3. Customer & production pressure (open Sentry crash tickets, Clients-linked tickets)
 * 4. Repeated agent mistakes (regressed project corrections with evidence + inline actions)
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
      href: `/admin/automations/triggers/${encodeURIComponent(trigger.id)}`,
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
      href: approval.taskId ? taskHref(approval.taskId) : '/approvals',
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
    seenPulseTasks.add(task.id)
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
  for (const task of input.sentryOpenTasks) {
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
      title: clamp(task.title, 160, 'Clients-linked ticket'),
      priority: task.priority,
      href: taskHref(task.id),
    })
  }

  const regressedCorrections: ProjectDashboardCorrectionItem[] = []
  for (const thought of input.regressedThoughts) {
    const meta = asRecord(thought.metadata)
    if (meta.correction !== true || meta.status !== 'regressed') continue
    regressedCorrections.push({
      id: thought.id,
      rule: clamp(thought.content, 240, 'Repeated agent mistake'),
      recurrenceCount: Math.max(1, readInt(meta, 'recurrenceCount')),
      checkedCount: readInt(meta, 'checkedCount'),
      cleanStreak: readInt(meta, 'cleanStreak'),
      lastNotes: readNotes(meta, 'lastNotes'),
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
    actorContext: AuthorizedActionContext
    liveVerificationTargetRevision: number
    organizationId: string
    projectId: string
    teamId: string | null | undefined
  },
): Promise<ProjectDashboardSignalsResult> => {
  const { actorContext, liveVerificationTargetRevision, organizationId, teamId, projectId } = input
  const hasTeam = isSelectedTeam(teamId)

  const [
    scopedBrokenTriggers,
    webhookTriggers,
    waitingWork,
    candidateApprovals,
    activeDevThreads,
    candidateLiveVerifications,
    reviewTasks,
    customerLinks,
    regressedThoughts,
  ] = await Promise.all([
    prisma.agentTrigger.findMany({
      where: {
        scopeProjectId: projectId,
        retiredAt: null,
        status: { in: ['error', 'needs_reauthorization'] },
        agent: { organizationId, deletedAt: null },
      },
      select: { id: true, name: true, status: true, healthReason: true },
      orderBy: { updatedAt: 'desc' },
      take: 6,
    }),
    prisma.agentTrigger.findMany({
      where: {
        type: 'webhook',
        retiredAt: null,
        agent: { organizationId, deletedAt: null },
      },
      select: { id: true, name: true, status: true, healthReason: true, config: true },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    }),
    prisma.agentTicketWork.findMany({
      where: { organizationId, projectId, status: 'waiting_machine' },
      select: { taskId: true, task: { select: { title: true, runId: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 8,
    }),
    prisma.approvalRequest.findMany({
      where: {
        organizationId,
        projectId,
        status: 'pending',
        AND: [approvalVisibilityWhere(actorContext)],
      },
      orderBy: { createdAt: 'desc' },
      take: 16,
    }),
    hasTeam
      ? prisma.devThreadLink.findMany({
        where: {
          organizationId,
          teamId,
          projectId,
          state: { in: [...liveDevThreadStates] },
        },
        select: { id: true, taskId: true, title: true, state: true, waitingKind: true, model: true },
        orderBy: { updatedAt: 'desc' },
        take: 6,
      })
      : Promise.resolve([]),
    prisma.task.findMany({
      where: {
        organizationId,
        projectId,
        archivedAt: null,
        status: { notIn: [...CLOSED_TASK_STATUSES] },
        liveVerification: { not: Prisma.AnyNull },
      },
      select: { id: true, title: true, runId: true, liveVerification: true, liveVerificationRevision: true },
      orderBy: { updatedAt: 'desc' },
      take: 24,
    }),
    prisma.task.findMany({
      where: { organizationId, projectId, archivedAt: null, status: 'review' },
      select: { id: true, title: true, runId: true },
      orderBy: { updatedAt: 'desc' },
      take: 10,
    }),
    prisma.commsConversationTicket.findMany({
      where: {
        organizationId,
        taskId: { not: null },
        task: { projectId, archivedAt: null, status: { notIn: [...CLOSED_TASK_STATUSES] } },
      },
      select: { task: { select: { id: true, title: true, priority: true, runId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    hasTeam
      ? prisma.thought.findMany({
        where: {
          organizationId,
          teamId,
          audienceType: 'project',
          audienceId: projectId,
          deletedAt: null,
          privateToAgentId: null,
          visibility: { not: 'private' },
          memoryType: 'procedural',
          memoryCategory: 'constraint',
          disclosureSources: { none: {} },
          AND: [
            { metadata: { path: ['correction'], equals: true } },
            { metadata: { path: ['status'], equals: 'regressed' } },
          ],
        },
        select: { id: true, content: true, metadata: true },
        orderBy: { updatedAt: 'desc' },
        take: 8,
      })
      : Promise.resolve([]),
  ])

  const projectSentryTriggers = webhookTriggers.filter((trigger) =>
    isProjectSentryWebhookTrigger(trigger.config, projectId),
  )
  const brokenTriggerMap = new Map<
    string,
    { id: string; name: string | null; status: string; healthReason: string | null }
  >()
  for (const trigger of scopedBrokenTriggers) brokenTriggerMap.set(trigger.id, trigger)
  for (const trigger of projectSentryTriggers) {
    if (trigger.status === 'error' || trigger.status === 'needs_reauthorization') {
      brokenTriggerMap.set(trigger.id, {
        id: trigger.id,
        name: trigger.name,
        status: trigger.status,
        healthReason: trigger.healthReason,
      })
    }
  }

  const sentryTriggerIds = projectSentryTriggers.map((trigger) => trigger.id)
  const sentryDeliveries = sentryTriggerIds.length > 0
    ? await prisma.agentTriggerDelivery.findMany({
      where: {
        source: 'sentry:issue',
        triggerId: { in: sentryTriggerIds },
      },
      select: { payload: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    : []
  const sentryTicketIds = [...new Set(
    sentryDeliveries
      .map((row) => asRecord(row.payload).ticketId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )]

  const sentryOpenTasksRaw = sentryTicketIds.length > 0
    ? await prisma.task.findMany({
      where: {
        organizationId,
        projectId,
        id: { in: sentryTicketIds },
        archivedAt: null,
        status: { notIn: [...CLOSED_TASK_STATUSES] },
      },
      select: { id: true, title: true, priority: true, runId: true },
      orderBy: { updatedAt: 'desc' },
      take: 8,
    })
    : []

  const failedVerificationCandidates = candidateLiveVerifications.filter((task) =>
    isFailedTaskLiveVerification(task, liveVerificationTargetRevision),
  )

  // Canonical viewer readability across all run-derived tasks shown on the dashboard.
  const allRunIds = [...new Set([
    ...waitingWork.map((row) => row.task?.runId),
    ...failedVerificationCandidates.map((row) => row.runId),
    ...reviewTasks.map((row) => row.runId),
    ...customerLinks.map((row) => row.task?.runId),
    ...sentryOpenTasksRaw.map((row) => row.runId),
  ].filter((id): id is string => Boolean(id)))]

  const readableRunIds = allRunIds.length > 0
    ? await filterReadableRunDerivedIds(prisma, {
      organizationId,
      sourceActor: actorContext,
      runIds: allRunIds,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    : new Set<string>()
  const canReadTask = (runId: string | null | undefined): boolean => !runId || readableRunIds.has(runId)

  // Canonical approval eligibility: only count/show approvals this viewer can decide.
  const actionableApprovals: ProjectDashboardSignalInputs['pendingApprovals'][number][] = []
  for (const approval of candidateApprovals) {
    const refusal = await approvalDecisionRefusal(prisma, approval, actorContext)
    if (refusal === null) {
      actionableApprovals.push({
        id: approval.id,
        action: approval.action,
        toolName: approval.toolName,
        taskId: approval.taskId,
      })
    }
    if (actionableApprovals.length >= 6) break
  }

  return buildProjectDashboardSignals({
    projectId,
    brokenTriggers: [...brokenTriggerMap.values()],
    waitingMachineWork: waitingWork
      .filter((row) => canReadTask(row.task?.runId))
      .map((row) => ({ taskId: row.taskId, taskTitle: row.task?.title ?? null })),
    pendingApprovals: actionableApprovals,
    activeDevThreads,
    failedVerificationTasks: failedVerificationCandidates
      .filter((task) => canReadTask(task.runId))
      .map((task) => ({ id: task.id, title: task.title })),
    reviewTasks: reviewTasks
      .filter((task) => canReadTask(task.runId))
      .map((task) => ({ id: task.id, title: task.title })),
    customerTasks: customerLinks
      .map((row) => row.task)
      .filter((task): task is NonNullable<typeof task> => Boolean(task) && canReadTask(task?.runId))
      .map((task) => ({ id: task.id, title: task.title, priority: task.priority })),
    sentryOpenTasks: sentryOpenTasksRaw
      .filter((task) => canReadTask(task.runId))
      .map((task) => ({ id: task.id, title: task.title, priority: task.priority })),
    regressedThoughts,
  })
}

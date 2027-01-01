import { Prisma, type PrismaClient } from '@prisma/client'
import {
  CLOSED_DEPENDENCY_STATUSES,
  effectiveAutonomousDriveParallel,
  ProjectAutonomousDriveModeSchema,
  TICKET_WORK_LIVE_STATUSES,
  TicketChangedStoredConfigSchema,
  type ProjectAutonomousDriveMode,
  type ProjectAutonomousDriveSummary,
} from '@nessie/schemas'

import { projectInTeamWhere } from '@nessie/db'
import { resolveBoardPlacement } from './board-placement.js'
import { projectDriveAgentWhere, readProjectDriveFollowUp, type ProjectDriveViewer } from './project-drive-follow-up.js'

export { projectDriveAgentWhere, readProjectDriveFollowUp, type ProjectDriveViewer }

type Db = PrismaClient | Prisma.TransactionClient

const BACKLOG_STATUSES = ['inbox', 'assigned'] as const
const PRIORITY_RANK: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  none: 4,
}

export type EligibleAutonomousBacklogTask = {
  id: string
  projectId: string
  boardId: string
  title: string | null
  priority: string
  number: number | null
  position: number
  fromColumnId: string | null
  createdAt: Date
}

export type ProjectDriveTriggerInfo = {
  id: string
  agentId: string
  organizationId: string
  enabled: boolean
  status: string
  targetChannelId: string | null
  config: unknown
  boardId: string
  pickupColumnIds: string[]
  typeIds: string[]
  endOn: Array<{ category: 'todo' | 'done' } | { id: string }>
  boardResearch: boolean
  admission: string | undefined
}

const parseTriggerInfo = (
  organizationId: string,
  row: {
    id: string
    agentId: string | null
    enabled: boolean
    status: string
    targetChannelId: string | null
    config: unknown
  },
): ProjectDriveTriggerInfo | null => {
  if (!row.agentId) return null
  const parsed = TicketChangedStoredConfigSchema.safeParse(row.config)
  if (!parsed.success) return null
  return {
    id: row.id,
    agentId: row.agentId,
    organizationId,
    enabled: row.enabled,
    status: row.status,
    targetChannelId: row.targetChannelId,
    config: row.config,
    boardId: parsed.data.boardId,
    pickupColumnIds: parsed.data.pickup?.columnIds ?? [],
    typeIds: parsed.data.typeIds,
    endOn: parsed.data.endOn,
    boardResearch: Boolean(parsed.data.boardResearch),
    admission: parsed.data.admission,
  }
}

export const findProjectDriveTrigger = async (
  db: Db,
  input: { organizationId: string; projectId: string; agentId: string },
): Promise<ProjectDriveTriggerInfo | null> => {
  const rows = await db.agentTrigger.findMany({
    where: {
      agent: { organizationId: input.organizationId },
      agentId: input.agentId,
      type: 'ticket_changed',
      scopeProjectId: input.projectId,
      retiredAt: null,
    },
    orderBy: [{ enabled: 'desc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      agentId: true,
      enabled: true,
      status: true,
      targetChannelId: true,
      config: true,
    },
  })
  const parsed = rows
    .map((row) => parseTriggerInfo(input.organizationId, row))
    .filter((row): row is ProjectDriveTriggerInfo => row !== null)
  return parsed.find((row) => row.enabled && row.status === 'active' && row.pickupColumnIds.length > 0 && !row.boardResearch)
    ?? parsed[0]
    ?? null
}

/**
 * Unblocked, unassigned, non-epic native backlog tasks eligible for autonomous
 * pickup by `agentId` on `trigger.boardId`, sorted deterministically by
 * priority, board position, ticket number, and creation time.
 */
export const findEligibleAutonomousBacklogTasks = async (
  db: Db,
  input: {
    organizationId: string
    projectId: string
    agentId: string
    trigger: Pick<ProjectDriveTriggerInfo, 'boardId' | 'pickupColumnIds' | 'typeIds' | 'endOn'>
    limit?: number
  },
): Promise<EligibleAutonomousBacklogTask[]> => {
  const board = await db.board.findUnique({
    where: { id: input.trigger.boardId },
    select: {
      id: true,
      isDefault: true,
      projectId: true,
      archivedAt: true,
      columns: { select: { id: true, category: true, position: true } },
    },
  })
  if (!board || board.archivedAt || board.projectId !== input.projectId) return []
  const pickupSet = new Set(input.trigger.pickupColumnIds)
  if (pickupSet.size === 0) return []
  const terminalEndSet = new Set<string>()
  for (const entry of input.trigger.endOn) {
    if ('id' in entry) {
      const col = board.columns.find((c) => c.id === entry.id)
      if (!col || !['inbox', 'backlog', 'todo'].includes(col.category)) terminalEndSet.add(entry.id)
    } else if (entry.category !== 'todo') {
      for (const col of board.columns) if (col.category === entry.category) terminalEndSet.add(col.id)
    }
  }

  const tasks = await db.task.findMany({
    where: {
      organizationId: input.organizationId,
      projectId: input.projectId,
      archivedAt: null,
      status: { in: [...BACKLOG_STATUSES] },
      assigneeUserId: null,
      OR: [{ assigneeAgentId: null }, { assigneeAgentId: input.agentId }],
      AND: [
        board.isDefault
          ? { OR: [{ boardId: board.id }, { boardId: null }] }
          : { boardId: board.id },
        { OR: [{ typeId: null }, { type: { role: { not: 'epic' } } }] },
        ...(input.trigger.typeIds.length > 0 ? [{ typeId: { in: input.trigger.typeIds } }] : []),
        // Skip externally mirrored Linear/source-owned tickets to avoid breaking write-back.
        { externalLink: null },
        { agentWork: { none: { status: { in: [...TICKET_WORK_LIVE_STATUSES] } } } },
        // Unblocked: every non-archived prerequisite must already be done or cancelled.
        {
          dependencies: {
            none: { dependsOn: { archivedAt: null, status: { notIn: [...CLOSED_DEPENDENCY_STATUSES] } } },
          },
        },
      ],
    },
    select: {
      id: true,
      projectId: true,
      title: true,
      priority: true,
      number: true,
      status: true,
      archivedAt: true,
      createdAt: true,
      placements: { where: { boardId: board.id }, select: { columnId: true, position: true }, take: 1 },
    },
    take: 250,
  })

  const eligible: EligibleAutonomousBacklogTask[] = []
  for (const task of tasks) {
    const pin = task.placements[0]
    const placement = resolveBoardPlacement(
      { status: task.status, archivedAt: task.archivedAt },
      board.columns,
      pin,
    )
    const columnId = placement?.columnId ?? null
    if (columnId && (pickupSet.has(columnId) || terminalEndSet.has(columnId))) continue
    const col = columnId ? board.columns.find((c) => c.id === columnId) : null
    if (col && ['in_progress', 'review', 'done', 'cancelled'].includes(col.category)) continue
    eligible.push({
      id: task.id,
      projectId: input.projectId,
      boardId: board.id,
      title: task.title,
      priority: task.priority,
      number: task.number,
      position: pin?.position ?? Number.MAX_SAFE_INTEGER,
      fromColumnId: columnId,
      createdAt: task.createdAt,
    })
  }

  eligible.sort((left, right) => {
    const pDiff = (PRIORITY_RANK[left.priority] ?? 9) - (PRIORITY_RANK[right.priority] ?? 9)
    if (pDiff !== 0) return pDiff
    if (left.position !== right.position) return left.position - right.position
    const leftNum = left.number ?? Number.MAX_SAFE_INTEGER
    const rightNum = right.number ?? Number.MAX_SAFE_INTEGER
    if (leftNum !== rightNum) return leftNum - rightNum
    return left.createdAt.getTime() - right.createdAt.getTime()
  })

  return typeof input.limit === 'number' ? eligible.slice(0, input.limit) : eligible
}

const buildDriveSummary = async (
  db: Db,
  input: {
    organizationId: string
    project: { id: string; name: string }
    viewer: ProjectDriveViewer | null
    agent: { id: string; name: string }
    drive: {
      mode: string
      maxParallel: number | null
      authorizedByUserId: string
      authorizedAt: Date
      note: string | null
    } | null
    trigger: ProjectDriveTriggerInfo | null
  },
): Promise<ProjectAutonomousDriveSummary> => {
  const mode: ProjectAutonomousDriveMode = ProjectAutonomousDriveModeSchema.safeParse(input.drive?.mode).data ?? 'off'
  const maxParallel = mode === 'off' ? null : (input.drive?.maxParallel ?? null)
  const effectiveMaxParallel = effectiveAutonomousDriveParallel(mode, maxParallel)
  const [liveWorks, eligible, followUp] = await Promise.all([
    db.agentTicketWork.findMany({
      where: {
        organizationId: input.organizationId,
        projectId: input.project.id,
        agentId: input.agent.id,
        status: { in: [...TICKET_WORK_LIVE_STATUSES] },
      },
      select: { task: { select: { status: true } } },
    }),
    input.trigger && input.trigger.pickupColumnIds.length > 0 && !input.trigger.boardResearch
      ? findEligibleAutonomousBacklogTasks(db, {
          organizationId: input.organizationId,
          projectId: input.project.id,
          agentId: input.agent.id,
          trigger: input.trigger,
        })
      : Promise.resolve([]),
    readProjectDriveFollowUp(db, {
      organizationId: input.organizationId, projectId: input.project.id, agentId: input.agent.id, viewer: input.viewer,
    }),
  ])
  let activeInProgress = 0
  let activeReview = 0
  for (const row of liveWorks) {
    if (row.task.status === 'review') activeReview += 1
    else activeInProgress += 1
  }
  return {
    projectId: input.project.id,
    projectName: input.project.name,
    agentId: input.agent.id,
    agentName: input.agent.name,
    mode,
    maxParallel,
    effectiveMaxParallel,
    activeInProgress,
    activeReview,
    unblockedBacklog: eligible.length,
    followUp,
    triggerId: input.trigger?.id ?? null,
    triggerEnabled: Boolean(input.trigger?.enabled && input.trigger.status === 'active'),
    authorizedByUserId: input.drive?.authorizedByUserId ?? null,
    authorizedAt: input.drive ? input.drive.authorizedAt.toISOString() : null,
    note: input.drive?.note ?? null,
  }
}

export const readProjectAutonomousDrive = async (
  db: Db,
  input: { organizationId: string; projectId: string; agentId: string; viewer: ProjectDriveViewer | null },
): Promise<ProjectAutonomousDriveSummary | null> => {
  const [project, agent, drive, trigger] = await Promise.all([
    db.project.findFirst({
      where: { id: input.projectId, organizationId: input.organizationId, deletedAt: null, archivedAt: null },
      select: { id: true, name: true },
    }),
    db.agent.findFirst({
      // Only a confined ticket run reads its own drive without a person. It gets no question IDs.
      where: input.viewer
        ? { id: input.agentId, ...projectDriveAgentWhere(input.organizationId, input.viewer) }
        : { id: input.agentId, organizationId: input.organizationId, deletedAt: null },
      select: { id: true, name: true },
    }),
    db.projectAutonomousDrive.findUnique({
      where: { projectId_agentId: { projectId: input.projectId, agentId: input.agentId } },
      select: { mode: true, maxParallel: true, authorizedByUserId: true, authorizedAt: true, note: true },
    }),
    findProjectDriveTrigger(db, input),
  ])
  if (!project || !agent) return null
  return buildDriveSummary(db, {
    organizationId: input.organizationId, project, agent, drive, trigger, viewer: input.viewer,
  })
}

export const listProjectAutonomousDrivesForProject = async (
  db: Db,
  input: { organizationId: string; projectId: string; viewer: ProjectDriveViewer },
): Promise<ProjectAutonomousDriveSummary[]> => {
  const project = await db.project.findFirst({
    where: { id: input.projectId, organizationId: input.organizationId, deletedAt: null, archivedAt: null },
    select: { id: true, name: true },
  })
  if (!project) return []
  const [drives, triggers] = await Promise.all([
    db.projectAutonomousDrive.findMany({
      where: { organizationId: input.organizationId, projectId: input.projectId },
      select: {
        agentId: true, mode: true, maxParallel: true,
        authorizedByUserId: true, authorizedAt: true, note: true,
      },
    }),
    db.agentTrigger.findMany({
      where: {
        agent: { organizationId: input.organizationId },
        type: 'ticket_changed',
        scopeProjectId: input.projectId,
        retiredAt: null,
        agentId: { not: null },
      },
      select: { agentId: true },
    }),
  ])
  const agentIds = [...new Set([
    ...drives.map((d) => d.agentId),
    ...triggers.map((t) => t.agentId).filter((id): id is string => Boolean(id)),
  ])]
  const summaries = await Promise.all(agentIds.map((agentId) =>
    readProjectAutonomousDrive(db, { ...input, agentId }),
  ))
  return summaries.filter((item): item is ProjectAutonomousDriveSummary => item !== null)
    .sort((a, b) => a.agentName.localeCompare(b.agentName))
}

export const listProjectAutonomousDrivesForAgent = async (
  db: Db,
  input: ProjectDriveViewer & { organizationId: string; agentId: string },
): Promise<ProjectAutonomousDriveSummary[]> => {
  const [drives, triggers] = await Promise.all([
    db.projectAutonomousDrive.findMany({
      where: { organizationId: input.organizationId, teamId: input.teamId, agentId: input.agentId },
      select: { projectId: true },
    }),
    db.agentTrigger.findMany({
      where: {
        agent: { organizationId: input.organizationId },
        agentId: input.agentId,
        type: 'ticket_changed',
        retiredAt: null,
        scopeProjectId: { not: null },
      },
      select: { scopeProjectId: true },
    }),
  ])
  const projectIds = [...new Set([
    ...drives.map((d) => d.projectId),
    ...triggers.map((t) => t.scopeProjectId).filter((id): id is string => Boolean(id)),
  ])]
  if (projectIds.length === 0) return []
  const readableProjects = await db.project.findMany({
    where: {
      id: { in: projectIds },
      organizationId: input.organizationId,
      deletedAt: null,
      archivedAt: null,
      channelRoot: false,
      AND: [projectInTeamWhere(input.teamId, input.userId ?? null)],
    },
    select: { id: true },
    orderBy: { name: 'asc' },
  })
  const summaries = await Promise.all(readableProjects.map((project) =>
    readProjectAutonomousDrive(db, {
      organizationId: input.organizationId,
      projectId: project.id,
      viewer: { userId: input.userId, teamId: input.teamId, uoaMembershipVerified: input.uoaMembershipVerified },
      agentId: input.agentId,
    }),
  ))
  return summaries.filter((item): item is ProjectAutonomousDriveSummary => item !== null)
}

export const setProjectAutonomousDrive = async (
  db: Db,
  input: {
    organizationId: string
    teamId: string
    projectId: string
    agentId: string
    mode: ProjectAutonomousDriveMode
    maxParallel?: number | null
    note?: string | null
    authorizedByUserId: string
    uoaMembershipVerified?: boolean
    authorizedByMessageId?: string | null
    authorizedByOrigin?: Prisma.InputJsonValue | null
    now?: Date
  },
): Promise<ProjectAutonomousDriveSummary> => {
  const mode = ProjectAutonomousDriveModeSchema.parse(input.mode)
  const normalizedMax = mode === 'off'
    ? null
    : input.maxParallel === undefined
      ? null
      : input.maxParallel
  const note = input.note === undefined ? undefined : (input.note?.trim() || null)
  const authorizedAt = input.now ?? new Date()

  const viewer = { teamId: input.teamId, userId: input.authorizedByUserId,
    uoaMembershipVerified: input.uoaMembershipVerified }
  const visible = await db.agent.findFirst({
    where: { id: input.agentId, ...projectDriveAgentWhere(input.organizationId, viewer) }, select: { id: true },
  })
  if (!visible) throw new Error('Agent not found.')
  await db.projectAutonomousDrive.upsert({
    where: { projectId_agentId: { projectId: input.projectId, agentId: input.agentId } },
    create: {
      organizationId: input.organizationId,
      teamId: input.teamId,
      projectId: input.projectId,
      agentId: input.agentId,
      mode,
      maxParallel: normalizedMax,
      authorizedByUserId: input.authorizedByUserId,
      authorizedByMessageId: input.authorizedByMessageId ?? null,
      authorizedByOrigin: input.authorizedByOrigin ?? Prisma.JsonNull,
      authorizedAt,
      note: note ?? null,
    },
    update: {
      teamId: input.teamId,
      mode,
      maxParallel: normalizedMax,
      authorizedByUserId: input.authorizedByUserId,
      authorizedByMessageId: input.authorizedByMessageId ?? null,
      authorizedByOrigin: input.authorizedByOrigin ?? Prisma.JsonNull,
      authorizedAt,
      ...(note !== undefined ? { note } : {}),
    },
  })

  const summary = await readProjectAutonomousDrive(db, {
    viewer,
    organizationId: input.organizationId,
    projectId: input.projectId,
    agentId: input.agentId,
  })
  if (!summary) throw new Error('Project or agent is no longer available.')
  return summary
}

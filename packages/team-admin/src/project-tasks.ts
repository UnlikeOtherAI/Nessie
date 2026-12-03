import { enqueueClientTaskReminder } from './client-task-reminders.js'
import type { ClientTaskReference } from '@nessie/schemas'
import type { Prisma, PrismaClient, TaskPriority, TaskStatus } from '@prisma/client'
import { claimTaskEmbeddingInTransaction } from '@nessie/db'
import {
  type AuthorizedActionContext,
  type TaskEmbedOrigin,
  type TaskEventOrigin,
  parseLinearBoardConfig, statusToCategory,
} from '@nessie/schemas'
import { isAgentAccessibleToActor } from './access-checks.js'
import { ticketAssigneeUserWhere } from './ticket-assignee-filter.js'
import { projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import {
  isUuid,
  projectTaskVisibilityWhere,
  taskEventAuthorship,
  type ProjectTaskVisibility,
} from './task-access.js'
import { recordColumnEntered, resolveHomeColumnId } from './task-column-events.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { recordPickupAssignment, resolvePickupAssignmentForStatus } from './ticket-work-pickup.js'
import {
  linkUploadsToTask,
  mapProjectTaskWithCount,
  mapProjectTasksWithCounts,
  recordAttachmentsAdded,
} from './task-attachments.js'
import { applyTaskLabelPlan, type TaskLabelSetError } from './task-labels.js'
import {
  catchTaskTypeOffBoard,
  lockTaskForTypeChange,
  refuseTaskTypeOffBoard,
  type TaskTypeSetError,
} from './task-types.js'
import {
  catchTaskHierarchyRefusal,
  lockAndCheckTaskHierarchy,
  planTaskHierarchy,
  type ParentReadable,
  type TaskHierarchyError,
} from './task-hierarchy.js'
import { isProjectTaskTransitionValid } from './project-task-status.js'
import type { BoardSourceWriteBack, BoardSourceWriteBackError } from './board-source-writeback.js'
import { dropStalePlacements } from './project-task-move.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import {
  boardTaskPoolWhere,
  resolveProjectTaskDetailPlacement,
  resolveTaskHomeBoard,
} from './board-placement.js'

import type { UoaRosterDeps } from './uoa-org-roster.js'
import { ticketRecipientsForActor, type ProjectTaskAssignmentAttention } from './project-task-assignment.js'
export { assignProjectTask, listAssignableProjectTaskUsers, type AssignableProjectTaskUser,
  type ProjectTaskAssignmentAttention, type ProjectTaskAssignError } from './project-task-assignment.js'

export { updateProjectTask, type ProjectTaskUpdateFields } from './project-task-update.js'

export {
  projectTaskVisibilityWhere,
  type ProjectTaskVisibility,
} from './task-access.js'

const isOrganizationProject = async (
  prisma: Pick<PrismaClient, 'project'>,
  organizationId: string,
  projectId: string,
): Promise<boolean> => Boolean(await prisma.project.findFirst({
  where: { id: projectId, organizationId },
  select: { id: true },
}))

export const listProjectTasks = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: {
    assigneeUserId?: string
    ownerUserId?: string
    status?: TaskStatus
    projectId?: string
    /** Exactly these tickets — a chat ticket list reading back its pointer. */
    ids?: readonly string[]
  },
  /**
   * The reader's ticket visibility, team first. Absent only for a caller that
   * gates the project itself before it shows anything (the worker's ticket
   * tools ask `projectFor`, which carries the run's team).
   */
  visibility?: ProjectTaskVisibility,
): Promise<ProjectTaskRecord[]> => {
  const tasks = await prisma.task.findMany({
    where: {
      organizationId,
      ...(filters.ids ? { id: { in: [...filters.ids] } } : {}),
      ...(filters.ownerUserId ? { ownerUserId: filters.ownerUserId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      AND: [
        ...(filters.assigneeUserId ? [ticketAssigneeUserWhere(filters.assigneeUserId)] : []),
        ...(visibility ? [projectTaskVisibilityWhere(visibility)] : []),
      ],
    },
    include: projectTaskInclude,
    orderBy: { updatedAt: 'desc' },
    take: 200,
  })
  return mapProjectTasksWithCounts(prisma, tasks)
}

export const getProjectTask = async (
  prisma: PrismaClient,
  taskId: string,
  organizationId: string,
  /**
   * The reader's ticket visibility, team first. Absent only for a caller that
   * gates the project itself before it shows anything (the worker's ticket
   * tools ask `projectFor`, which carries the run's team).
   */
  visibility?: ProjectTaskVisibility,
): Promise<ProjectTaskRecord | null> => {
  const task = await prisma.task.findFirst({
    where: { id: taskId, organizationId, ...(visibility ? projectTaskVisibilityWhere(visibility) : {}) },
    include: projectTaskInclude,
  })
  return task ? mapProjectTaskWithCount(prisma, task) : null
}

export type CreateProjectTaskInput = {
  id?: string
  actorContext: AuthorizedActionContext
  organizationId: string
  createdByUserId: string
  title: string
  purpose?: string
  detail?: string
  projectId?: string
  /**
   * The team a projectless ticket is recorded in; absent ⇒ the creator's
   * selected team (`actorContext.tenant.teamId`). Ignored with a project.
   */
  teamId?: string
  /** The board the task is created on; absent ⇒ the project's default board. */
  boardId?: string
  iterationId?: string
  storyPoints?: number
  priority?: TaskPriority
  clientReference?: ClientTaskReference
  remindAt?: Date | null
  /** Current selected-team people, resolved by the authenticated caller. */
  rosterDeps?: UoaRosterDeps
  assignmentMember?: (userId: string) => Promise<boolean>
  dueDate?: Date | null
  assigneeUserId?: string
  assigneeAgentId?: string
  ownerUserId?: string
  assignmentAttention?: ProjectTaskAssignmentAttention
  /** The project's labels to put on the new ticket. */
  labelIds?: readonly string[]
  /** A type of the board the ticket lands on; absent is "No type". */
  typeId?: string
  /** An open epic of the board the ticket lands on; absent is "in no epic". */
  parentTaskId?: string
  /** The door's own read gate, asked of the epic named: one the caller cannot read is not found. */
  parentReadable?: ParentReadable
  /** The creator's own unlinked uploads (description images) to link to it. */
  attachmentIds?: readonly string[]
  /** Semantic projection claimed while the originating session still exists. */
  embedding?: { model: string; origin?: TaskEmbedOrigin }
  /** Set when an agent creates the ticket; see `TaskActor`. */
  agentId?: string | null
  unattended?: boolean
  /** The authenticated door, stamped by the caller's auth layer; absent ⇒ `system`. */
  origin?: TaskEventOrigin
}

export type ProjectTaskCreateError = {
  error: 'ASSIGNEE_NOT_MEMBER' | 'ASSIGNEE_AGENT_NOT_FOUND' | 'OWNER_NOT_MEMBER' | 'PROJECT_NOT_FOUND' | 'ITERATION_NOT_FOUND' | 'BOARD_NOT_FOUND' | 'BOARD_MANAGED'
} | TaskLabelSetError | TaskTypeSetError | TaskHierarchyError

export const createProjectTask = async (
  prisma: PrismaClient,
  input: CreateProjectTaskInput,
  transaction?: Prisma.TransactionClient,
): Promise<ProjectTaskRecord | ProjectTaskCreateError> => {
  const db = transaction ?? prisma
  if (input.projectId && !(await isOrganizationProject(db, input.organizationId, input.projectId))) {
    return { error: 'PROJECT_NOT_FOUND' }
  }
  if (input.iterationId) {
    const iteration = await db.iteration.findFirst({
      where: { id: input.iterationId, projectId: input.projectId ?? undefined, organizationId: input.organizationId },
      select: { id: true },
    })
    if (!input.projectId || !iteration) return { error: 'ITERATION_NOT_FOUND' }
  }
  // A board id names the board the card lands on, and a board belongs to one
  // project — so a board from another project is a refusal, not a cross-project
  // create.
  if (input.boardId) {
    const board = await db.board.findFirst({
      where: { id: input.boardId, projectId: input.projectId ?? undefined },
      select: { id: true },
    })
    if (!input.projectId || !board) return { error: 'BOARD_NOT_FOUND' }
  }
  const landingBoard = await resolveTaskHomeBoard(db, {
    projectId: input.projectId ?? null, boardId: input.boardId ?? null })
  if (landingBoard && (await db.board.findUnique({ where: { id: landingBoard.id },
    select: { managedSourceId: true } }))?.managedSourceId) return { error: 'BOARD_MANAGED' }
  const recipients = input.ownerUserId || (input.assigneeUserId && !input.assignmentMember)
    ? await ticketRecipientsForActor(prisma, input.actorContext, input.rosterDeps) : null
  if (input.assigneeUserId && !(input.assignmentMember ? await input.assignmentMember(input.assigneeUserId)
    : recipients?.has(input.assigneeUserId))) return { error: 'ASSIGNEE_NOT_MEMBER' }
  if (input.assigneeAgentId && !(await isAgentAccessibleToActor(db, input.actorContext, input.assigneeAgentId))) return { error: 'ASSIGNEE_AGENT_NOT_FOUND' }
  if (input.ownerUserId && !recipients?.has(input.ownerUserId)) return { error: 'OWNER_NOT_MEMBER' }
  const labelIds = [...new Set(input.labelIds ?? [])]
  if (labelIds.length > 0) {
    // A new ticket is native, so every label is local; it only has to be a
    // label of the board the ticket lands on (`boardId`, else the default).
    const board = await resolveTaskHomeBoard(db, {
      projectId: input.projectId ?? null,
      boardId: input.boardId ?? null,
    })
    const labels = board
      ? await db.taskLabel.findMany({
          where: { id: { in: labelIds.filter(isUuid) }, boardId: board.id },
          select: { id: true },
        })
      : []
    const found = new Set(labels.map((label) => label.id))
    const missing = labelIds.find((id) => !found.has(id))
    if (missing) return { error: 'LABEL_NOT_ON_BOARD', labelId: missing }
  }
  // A type, like a label, is the landing board's; checked again under the new
  // row's locks below, where the default board can no longer change under it.
  const typeRefusal = await refuseTaskTypeOffBoard(
    db, { projectId: input.projectId ?? null, boardId: input.boardId ?? null }, input.typeId)
  if (typeRefusal) return typeRefusal
  // Its epic, and an epic type's sprint (H2–H8; an epic is created into no
  // sprint): checked here, and again under the project lock below.
  const hierarchyPatch = {
    typeId: input.typeId ?? null, parentTaskId: input.parentTaskId ?? null, iterationId: input.iterationId ?? null,
  }
  const hierarchy = input.typeId || input.parentTaskId
    ? await planTaskHierarchy(db, {
        id: null, organizationId: input.organizationId,
        projectId: input.projectId ?? null, boardId: input.boardId ?? null,
        typeId: null, parentTaskId: null, iterationId: null,
      }, hierarchyPatch, 'refuse', { parentReadable: input.parentReadable })
    : null
  if (hierarchy && 'error' in hierarchy) return hierarchy
  const unassigned = !input.assigneeUserId && !input.assigneeAgentId
  // A person creating an unassigned ticket straight into a start-work column
  // starts work there, and hands the ticket to its agent (`assignOnPickup`).
  const pickup = unassigned && input.projectId
    ? await resolvePickupAssignmentForStatus(prisma, {
        organizationId: input.organizationId,
        task: { id: null, projectId: input.projectId, boardId: input.boardId ?? null, status: 'inbox', typeId: input.typeId ?? null },
        fromColumnId: async () => null,
        actorId: input.createdByUserId,
        ...(input.origin ? { origin: input.origin } : {}),
      })
    : null
  const status: TaskStatus = unassigned && !pickup ? 'inbox' : 'assigned'
  const authorship = taskEventAuthorship({ ...input, userId: input.createdByUserId })
  const write = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    transaction ? work(transaction) : prisma.$transaction(work)
  const task = await catchTaskHierarchyRefusal(() =>
    catchTaskTypeOffBoard(input.typeId, () => write(async (tx) => {
    // The project row before the insert, and the epic judged again under it.
    if (hierarchy) await lockAndCheckTaskHierarchy(tx, hierarchy)
    if (input.projectId) {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${input.projectId}::uuid FOR UPDATE`
      const home = await resolveTaskHomeBoard(tx, { projectId: input.projectId, boardId: input.boardId ?? null })
      if (home && (await tx.board.findUnique({ where: { id: home.id },
        select: { managedSourceId: true } }))?.managedSourceId) return { error: 'BOARD_MANAGED' as const }
    }
    const created = await tx.task.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        organizationId: input.organizationId, projectId: input.projectId ?? null,
        teamId: input.projectId ? null : input.teamId ?? input.actorContext.tenant.teamId ?? null,
        boardId: input.boardId ?? null, typeId: input.typeId ?? null, parentTaskId: input.parentTaskId ?? null,
        iterationId: input.iterationId ?? null, storyPoints: input.storyPoints ?? null,
        priority: input.priority ?? 'medium', dueDate: input.dueDate ?? null,
        ...(input.clientReference ? { clientReference: input.clientReference } : {}),
        remindAt: input.remindAt ?? null, reminderGeneration: input.remindAt ? 1 : 0,
        createdByUserId: input.createdByUserId, title: input.title,
        purpose: input.purpose ?? null, detail: input.detail ?? null,
        assigneeUserId: input.assigneeUserId ?? null, assigneeAgentId: input.assigneeAgentId ?? pickup?.agentId ?? null,
        ownerUserId: input.ownerUserId ?? null, status,
      },
      include: projectTaskInclude,
    })
    if (created.remindAt) await enqueueClientTaskReminder(tx, created)
    // The insert holds the project row now, so the board the type was checked
    // against is still the one the ticket landed on.
    if (input.typeId) await lockTaskForTypeChange(tx, created.id, input.typeId)
    // Where the new ticket landed: creating one straight into a start-work
    // column is a pickup under the same origin rule as moving it there.
    const placement = await resolveProjectTaskDetailPlacement(tx, created)
    const event = await recordTaskEvent(tx, {
      taskId: created.id,
      eventType: 'created',
      payload: {
        ...authorship,
        assigneeUserId: input.assigneeUserId ?? null,
        boardId: placement?.boardId ?? null,
        columnId: placement?.columnId ?? null,
        typeId: input.typeId ?? null,
        parentTaskId: input.parentTaskId ?? null,
      },
      scope: { organizationId: input.organizationId, projectId: input.projectId ?? null },
    })
    if (pickup) {
      await recordPickupAssignment(tx, {
        taskId: created.id, scope: { organizationId: input.organizationId, projectId: input.projectId ?? null }, pickup,
      })
    }
    await input.assignmentAttention?.(tx, {
      actorUserId: input.createdByUserId, assigneeUserId: input.assigneeUserId ?? null,
      eventKey: `task-assigned:${event.id}`, organizationId: input.organizationId,
      projectId: input.projectId ?? null, taskId: created.id,
    })
    if (labelIds.length > 0) {
      await applyTaskLabelPlan(tx, {
        taskId: created.id, added: labelIds, removed: [], localAdd: labelIds, localRemove: [],
        ownedAdd: [], ownedRemove: [], upstreamLabelIds: null,
      }, { ...authorship, ownedWrittenUpstream: false })
    }
    const linked = await linkUploadsToTask(tx, {
      organizationId: input.organizationId, uploaderUserId: input.createdByUserId,
      taskId: created.id, attachmentIds: input.attachmentIds ?? [],
    })
    await recordAttachmentsAdded(tx, { taskId: created.id, by: input.createdByUserId, attachmentIds: linked })
    const result = linked.length > 0 || labelIds.length > 0
      ? await tx.task.findFirstOrThrow({ where: { id: created.id }, include: projectTaskInclude })
      : created
    if (input.embedding) {
      await claimTaskEmbeddingInTransaction(tx, {
        detail: created.detail,
        embeddingModel: input.embedding.model,
        id: created.id,
        organizationId: input.organizationId,
        ...(input.embedding.origin ? { origin: input.embedding.origin } : {}),
        purpose: created.purpose,
        title: created.title,
      })
    }
    return result
  })))
  if ('error' in task) return task
  return mapProjectTaskWithCount(db, task)
}

export type ProjectTaskTransitionError = {
  error: 'NOT_FOUND' | 'INVALID_TRANSITION' | 'SOURCE_MANAGED_COLUMN_REQUIRED'; from?: TaskStatus
} | BoardSourceWriteBackError

export const transitionProjectTask = async (
  prisma: PrismaClient,
  input: {
    taskId: string
    organizationId: string
    status: TaskStatus
    /** Null for an agent with no person behind it; see `moveProjectTaskToColumn`. */
    reason?: string
    actorId: string | null
    /** Set when an agent changes the status; see `TaskActor`. */
    agentId?: string | null
    unattended?: boolean
    /** The authenticated door, stamped by the caller's auth layer; absent ⇒ `system`. */
    origin?: TaskEventOrigin
  },
  writeBack?: BoardSourceWriteBack,
): Promise<ProjectTaskRecord | ProjectTaskTransitionError> => {
  const existing = await prisma.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId },
    select: {
      id: true, status: true, projectId: true, boardId: true, archivedAt: true,
      assigneeUserId: true, assigneeAgentId: true,
      externalLink: { select: { source: { select: { linearBoardConfig: true } } } },
    },
  })
  if (!existing) return { error: 'NOT_FOUND' }
  if (parseLinearBoardConfig(existing.externalLink?.source.linearBoardConfig)) {
    return { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' }
  }
  if (!isProjectTaskTransitionValid(existing.status, input.status)) return { error: 'INVALID_TRANSITION', from: existing.status }
  let confirmation: { id: string; inboundFingerprint: string } | undefined
  if (existing.externalLink) {
    if (!writeBack) return { error: 'SOURCE_UNAVAILABLE', detail: 'The provider connection is unavailable.' }
    const category = statusToCategory(input.status) ?? 'archived'
    const accepted = await writeBack.apply({ taskId: input.taskId, change: {}, category })
    if (!accepted) return { error: 'SOURCE_UNAVAILABLE', detail: 'This ticket is no longer linked to its source.' }
    if ('error' in accepted) return accepted
    if (!accepted.projection) return { error: 'SOURCE_UNAVAILABLE', detail: 'Map the resulting provider state and sync this ticket.' }
    confirmation = accepted.projection.link
    input = { ...input, status: accepted.projection.status }
    if (input.status === existing.status) {
      const task = await prisma.task.findUniqueOrThrow({ where: { id: input.taskId }, include: projectTaskInclude })
      return mapProjectTaskWithCount(prisma, task)
    }
  }
  const authorship = taskEventAuthorship({ ...input, userId: input.actorId })
  const scope = { organizationId: input.organizationId, projectId: existing.projectId }
  // A transition into a start-work column is a pickup like a drag there, so
  // it hands an unassigned ticket to the trigger's agent the same way.
  const proposedPickup = existing.projectId && !existing.assigneeUserId && !existing.assigneeAgentId
    ? await resolvePickupAssignmentForStatus(prisma, {
        organizationId: input.organizationId,
        task: { ...existing, projectId: existing.projectId, status: input.status },
        fromColumnId: () => resolveHomeColumnId(prisma, existing),
        actorId: input.actorId,
        ...(input.origin ? { origin: input.origin } : {}),
      })
    : null
  const task = await prisma.$transaction(async (tx) => {
    if (existing.externalLink || proposedPickup) await lockTicketForWork(tx, input.taskId)
    if (existing.externalLink) {
      const source = await tx.taskExternalLink.findUnique({ where: { taskId: input.taskId },
        select: { source: { select: { linearBoardConfig: true } } } })
      if (parseLinearBoardConfig(source?.source.linearBoardConfig)) {
        return { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' as const }
      }
    }
    const currentAssignee = proposedPickup ? await tx.task.findUnique({
      where: { id: input.taskId }, select: { assigneeUserId: true, assigneeAgentId: true },
    }) : null
    const pickup = currentAssignee && !currentAssignee.assigneeUserId && !currentAssignee.assigneeAgentId
      ? proposedPickup : null
    const fromColumnId = await resolveHomeColumnId(tx, existing)
    const { count } = await tx.task.updateMany({
      where: { id: input.taskId, organizationId: input.organizationId,
        status: confirmation ? input.status : existing.status, externalLink: confirmation },
      data: { status: input.status, ...(pickup ? { assigneeAgentId: pickup.agentId } : {}) },
    })
    if (count === 0) return null
    if (pickup) await recordPickupAssignment(tx, { taskId: input.taskId, scope, pickup })
    // A transition can move the task out of its pinned column's category —
    // into Archived, back out of it, or straight across. `resolveBoardPlacement`
    // ignores a stale pin, but leaving one behind would mean board-written data
    // that disagrees with the board, so it goes here on every board.
    await dropStalePlacements(tx, input.taskId)
    await recordTaskEvent(tx, {
      taskId: input.taskId,
      eventType: 'status_changed',
      payload: { ...authorship, from: existing.status, to: input.status,
        ...(input.reason ? { reason: input.reason } : {}) },
      scope,
    })
    // A new status is a new column on the ticket's board — the move a person
    // sees, and the one a ticket trigger reacts to.
    await recordColumnEntered(tx, {
      taskId: input.taskId,
      scope,
      fromColumnId,
      toColumnId: await resolveHomeColumnId(tx, { ...existing, status: input.status }),
      authorship,
    })
    return tx.task.findFirst({ where: { id: input.taskId }, include: projectTaskInclude })
  })
  if (task && 'error' in task) return task
  return task ? mapProjectTaskWithCount(prisma, task) : { error: 'INVALID_TRANSITION', from: existing.status }
}

/**
 * Tuck completed work behind the Archived toggle. One explicit project, never
 * an organisation-wide implicit set.
 *
 * `boardId` narrows further, to one board's own tickets — the Archive control
 * lives on a board's Done column, and a board owns its tickets, so a click
 * there must not reach another board's completed work. Omitted, it archives
 * the whole project, which is what the personal assistant's
 * `ticket_archive_done` asks for by naming a project and no board.
 */
export const archiveProjectDoneTasks = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    projectId: string
    boardId?: string | null
    olderThanDays?: number | null
  },
): Promise<{ count: number } | { error: 'BOARD_NOT_FOUND' }> => {
  let pool: Prisma.TaskWhereInput = {}
  if (input.boardId) {
    const board = await prisma.board.findFirst({
      where: { id: input.boardId, projectId: input.projectId },
      select: { id: true, isDefault: true },
    })
    if (!board) return { error: 'BOARD_NOT_FOUND' }
    pool = boardTaskPoolWhere(board)
  }
  const now = new Date()
  const cutoff = input.olderThanDays && input.olderThanDays > 0
    ? new Date(now.getTime() - input.olderThanDays * 86_400_000)
    : null
  const { count } = await prisma.task.updateMany({
    where: { organizationId: input.organizationId, projectId: input.projectId, status: 'done', archivedAt: null, ...pool, ...(cutoff ? { updatedAt: { lt: cutoff } } : {}) },
    data: { archivedAt: now },
  })
  return { count }
}

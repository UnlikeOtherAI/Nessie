import type { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import {
  archiveProjectDoneTasks,
  assignProjectTask,
  createProjectTask,
  createBoardSourceWriteBack,
  createProjectTaskAssignmentAttention,
  getProjectTask,
  isProjectTaskTransitionValid,
  listAssignableProjectTaskUsers,
  listBoardTasks,
  listEpicSummaries,
  listProjectTasks,
  loadEpicBoard,
  projectReadableParents,
  projectTicketActors,
  searchProjectTasks,
  searchProjectTasksHybrid,
  moveProjectTaskToColumn,
  projectTaskVisibilityWhere,
  resolveProjectTaskDetailPlacement,
  setProjectTaskIteration,
  transitionProjectTask,
  updateProjectTask,
  withBoardEpics,
  canModifyProject, linearReadableProjectIds,
  type CreateProjectTaskInput,
  type ProjectTaskUpdateFields,
  type ProjectTaskRecord,
  type ProjectTaskVisibility,
  type TicketReadable,
  type TicketSearchFilters,
  type LivePersonDisplayResolver,
} from '@nessie/team-admin'

import { canUserReadRunDerivedRecord, runIsSearchSafe } from './run-derived-read.js'
import { organizationPersonNames } from './organization-person-names.js'

// These route-facing names keep their established API while the work itself is
// shared with the personal assistant in @nessie/team-admin.
export type TaskVisibility = ProjectTaskVisibility & { sourceActor?: AuthorizedActionContext }
export type TaskUpdateFields = ProjectTaskUpdateFields

type TaskViewer = {
  sourceActor?: AuthorizedActionContext
  personDisplays?: LivePersonDisplayResolver
  organizationId: string
  /** The reader's selected team. */
  teamId: string
  userId: string
  uoaIdentity: UoaSessionIdentity | undefined
  isOrganizationAdmin?: boolean
}

/** The person a request reads tickets as. */
export const taskViewerOf = (
  actorContext: AuthorizedActionContext, personDisplays?: LivePersonDisplayResolver,
): TaskViewer => ({
  personDisplays, sourceActor: actorContext,
  organizationId: actorContext.tenant.organizationId,
  teamId: selectedTeamIdOf(actorContext.tenant),
  userId: actorContext.actor.actorId,
  uoaIdentity: actorContext.actionContext.uoaIdentity,
})

/**
 * The viewer rule every task read applies, as the callback the hierarchy
 * reads ask of each epic and each ticket counted in one — so an epic's
 * progress, and a child's link to it, never reveal a ticket this viewer could
 * not open (docs/standards/ticket-types-and-epics.md → "Reads").
 */
export const taskReadableBy = (prisma: PrismaClient, viewer: TaskViewer): TicketReadable =>
  (ticket) => canUserReadRunDerivedRecord(prisma, {
    organizationId: viewer.organizationId, sourceActor: viewer.sourceActor,
    runId: ticket.runId,
    uoaIdentity: viewer.uoaIdentity,
    userId: viewer.userId,
  })

/** Opening a public project adds a read path without adding a ticket write grant. */
const applyPublicReadAccess = (task: ProjectTaskRecord, visibility?: TaskVisibility): void => {
  if (visibility?.includePublicProjects && task.projectId
    && !visibility.accessibleProjectIds.includes(task.projectId)
    && task.ownerUserId !== visibility.actorUserId && task.assigneeUserId !== visibility.actorUserId) {
    task.viewerCanEdit = false
  }
}

/**
 * A task record as this viewer may read it: its `parentTaskId` only when it
 * names an epic of its own board the viewer can read. Every task response a
 * route sends goes through it — an id never confirms a ticket exists.
 */
export const projectTaskForViewer = async <T extends ProjectTaskRecord>(
  prisma: PrismaClient,
  task: T,
  viewer: TaskViewer,
): Promise<T> => {
  const projected = await projectReadableParents(prisma, [task], { isReadable: taskReadableBy(prisma, viewer) })
  const readable = projected[0] ?? task
  return (await projectTicketActors(prisma, [readable], {
    organizationId: viewer.organizationId, teamId: viewer.teamId, viewerUserId: viewer.userId,
    personNames: organizationPersonNames(prisma, viewer, viewer.personDisplays),
  }))[0]!
}

export const taskVisibilityWhere = projectTaskVisibilityWhere
export const listTasks = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: Parameters<typeof listProjectTasks>[2],
  visibility: TaskVisibility | undefined,
  userId: string,
  uoaIdentity: UoaSessionIdentity | undefined,
  personDisplays?: LivePersonDisplayResolver,
) => {
  const tasks = await listProjectTasks(prisma, organizationId, filters, visibility)
  const isReadable = taskReadableBy(prisma, {
    organizationId, teamId: visibility?.teamId ?? NO_SELECTED_TEAM_ID, uoaIdentity, userId,
    sourceActor: visibility?.sourceActor,
  })
  for (const task of tasks) applyPublicReadAccess(task, visibility)
  const readable = await Promise.all(tasks.map(isReadable))
  const visible = await projectReadableParents(prisma, tasks.filter((_, index) => readable[index]), { isReadable })
  return projectTicketActors(prisma, visible, {
    organizationId, teamId: visibility?.teamId ?? NO_SELECTED_TEAM_ID, viewerUserId: userId,
    personNames: organizationPersonNames(prisma, { organizationId,
      teamId: visibility?.teamId ?? NO_SELECTED_TEAM_ID, uoaIdentity }, personDisplays) })
}

/**
 * A board's placed task list, as this viewer may read it. A run-derived task
 * retains its run's prompt, so it takes the same disclosure decision as
 * `listTasks` and `getTask`: a row the viewer may not read is left out, exactly
 * as the task list leaves it out, rather than rendered as a card.
 * `truncated` still describes the board's own pool.
 *
 * `epics` is every epic among the cards or holding one of them, as the viewer
 * may read it — one a scrum board's sprint or the read cap left out included —
 * and a card's `parentTaskId` names one of those or is null.
 */
export const listBoardTasksForUser = async (
  prisma: PrismaClient,
  board: Parameters<typeof listBoardTasks>[1],
  options: Parameters<typeof listBoardTasks>[2],
  viewer: TaskViewer,
) => {
  const projectViewer = { ...viewer, isOrganizationAdmin: viewer.isOrganizationAdmin ?? false }
  const canonical = board.managedSourceId ? await linearReadableProjectIds(prisma, board.id, projectViewer) : undefined
  const editable = canonical ? await Promise.all(canonical.map(async projectId => ({ projectId,
    edit: await canModifyProject(prisma, projectViewer, projectId) }))) : undefined
  const { tasks, truncated } = await listBoardTasks(prisma, board, { ...options,
    ...(canonical ? { accessibleProjectIds: canonical } : {}) })
  const home = await prisma.project.findUnique({ where: { id: board.projectId }, select: { archivedAt: true } })
  for (const task of tasks) {
    if (editable) task.viewerCanEdit = editable.some(row => row.projectId === task.projectId && row.edit)
    if (home?.archivedAt) task.viewerCanEdit = false
  }
  const isReadable = taskReadableBy(prisma, viewer)
  const readable = await Promise.all(tasks.map(isReadable))
  const visible = tasks.filter((_, index) => readable[index])
  const homes = new Map<string, typeof visible>()
  for (const task of visible) {
    const home = task.boardId ?? board.id
    homes.set(home, [...(homes.get(home) ?? []), task])
  }
  const groups = await Promise.all([...homes].map(async ([homeId, cards]) => {
    const home = homeId === board.id ? board : await loadEpicBoard(prisma, homeId)
    return home ? withBoardEpics(prisma, home, cards, { isReadable }) : { tasks: [], epics: [] }
  }))
  const projected = new Map(groups.flatMap(group => group.tasks).map(task => [task.id, task]))
  const cards = visible.flatMap(task => projected.has(task.id) ? [projected.get(task.id)!] : [])
  const epics = groups.flatMap(group => group.epics)
  return { tasks: await projectTicketActors(prisma, cards, {
    organizationId: viewer.organizationId, teamId: viewer.teamId, viewerUserId: viewer.userId,
    personNames: organizationPersonNames(prisma, viewer, viewer.personDisplays),
  }), truncated, epics }
}

export const getTask = async (
  prisma: PrismaClient,
  taskId: string,
  organizationId: string,
  visibility: TaskVisibility | undefined,
  userId: string,
  uoaIdentity: UoaSessionIdentity | undefined,
  personDisplays: LivePersonDisplayResolver,
) => {
  const task = await getProjectTask(prisma, taskId, organizationId, visibility)
  const viewer = { personDisplays, organizationId, sourceActor: visibility?.sourceActor,
    teamId: visibility?.teamId ?? NO_SELECTED_TEAM_ID, uoaIdentity, userId }
  if (!task || !(await taskReadableBy(prisma, viewer)(task))) return null
  applyPublicReadAccess(task, visibility)
  return projectTaskForViewer(prisma, task, viewer)
}

/**
 * Where a readable ticket sits: its board and column, from the same resolver
 * the board draws cards with, the epic it is in and — for an epic — how far
 * along its tickets are, through the same epic read the board uses on the
 * ticket's own board. The detail route and `nessie_task_get` both answer it.
 */
export const describeTaskPlacement = async (
  prisma: PrismaClient,
  task: ProjectTaskRecord,
  viewer: TaskViewer,
) => {
  const boardPlacement = await resolveProjectTaskDetailPlacement(prisma, task)
  const board = boardPlacement ? await loadEpicBoard(prisma, boardPlacement.boardId) : null
  const isEpic = task.type?.role === 'epic'
  const epicIds = [...(task.parentTaskId ? [task.parentTaskId] : []), ...(isEpic ? [task.id] : [])]
  const epics = board
    ? await listEpicSummaries(prisma, board, epicIds, { isReadable: taskReadableBy(prisma, viewer) })
    : []
  const parent = epics.find((epic) => epic.id === task.parentTaskId) ?? null
  return {
    parentTaskId: parent ? task.parentTaskId : null,
    boardPlacement,
    parent,
    progress: isEpic ? epics.find((epic) => epic.id === task.id)?.progress ?? null : null,
  }
}

/** The detail projection remains entitlement-gated before its board lookup. */
export const getTaskDetail = async (
  prisma: PrismaClient,
  taskId: string,
  organizationId: string,
  visibility: TaskVisibility | undefined,
  userId: string,
  uoaIdentity: UoaSessionIdentity | undefined,
  personDisplays: LivePersonDisplayResolver,
) => {
  const task = await getTask(prisma, taskId, organizationId, visibility, userId, uoaIdentity, personDisplays)
  if (!task) return null
  const project = task.projectId
    ? await prisma.project.findUnique({ where: { id: task.projectId }, select: { archivedAt: true } }) : null
  return {
    ...task,
    viewerCanEdit: task.viewerCanEdit && !project?.archivedAt,
    ...(await describeTaskPlacement(prisma, task, {
      organizationId, teamId: visibility?.teamId ?? NO_SELECTED_TEAM_ID, uoaIdentity, userId,
    sourceActor: visibility?.sourceActor,
    })),
  }
}

/**
 * Search that powers the human Search page. It deliberately accepts only the
 * caller's entitled project ids: generic task visibility also includes
 * projectless and personally owned work, neither of which has this surface's
 * promised board doorway. Run-derived rows take the same disclosure decision
 * as list/detail before their title or provider key reaches the browser.
 */
export const searchTasksForUser = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: TicketSearchFilters,
  accessibleProjectIds: string[] | 'all',
  cursorSecret: string,
  userId: string,
  uoaIdentity: UoaSessionIdentity | undefined,
  teamId: string,
  personDisplays: LivePersonDisplayResolver | undefined,
  searchMode: {
    embeddingModel: string | null
    mode: 'fulltext' | 'semantic'
    queryEmbedding: number[] | null
  } = { embeddingModel: null, mode: 'fulltext', queryEmbedding: null },
  /** The agent credential a paired program searches with; its cursors continue for it alone. */
  credentialId?: string,
) => {
  const canonical = filters.boardId ? await linearReadableProjectIds(prisma, filters.boardId, {
    organizationId, userId, teamId, isOrganizationAdmin: accessibleProjectIds === 'all' }) : undefined
  const options = {
    ...(canonical ? { projectIds: canonical } : accessibleProjectIds === 'all' ? {} : { projectIds: accessibleProjectIds }),
    continuation: { secret: cursorSecret, userId, ...(credentialId ? { credentialId } : {}) },
    isReadable: async (task: ProjectTaskRecord) => (
      await runIsSearchSafe(prisma, task.runId)
      && canUserReadRunDerivedRecord(prisma, {
        organizationId,
        // A search row is never basis-bearing (`runIsSearchSafe`), so no
        // team-scoped basis is left to judge: the no-team id is exact here.
        runId: task.runId,
        uoaIdentity,
        userId,
      })
    ),
  }
  // Managed board membership and its canonical access predicate must be applied before paging.
  // The general hybrid index has no board-membership filter.
  const page = searchMode.mode === 'semantic' && canonical === undefined
    ? await searchProjectTasksHybrid(
        prisma,
        {
          embeddingModel: searchMode.embeddingModel,
          limit: filters.limit,
          organizationId,
          ...(accessibleProjectIds === 'all' ? {} : { projectIds: accessibleProjectIds }),
          query: filters.text ?? '',
          queryEmbedding: searchMode.queryEmbedding,
        },
        { isReadable: options.isReadable },
      )
    : await searchProjectTasks(prisma, organizationId, filters, options)
  // Once per page: a result's epic is named only when this viewer can read it.
  const data = await projectReadableParents(prisma, page.data, {
    isReadable: async (ticket) => (await runIsSearchSafe(prisma, ticket.runId))
      && taskReadableBy(prisma, { organizationId, teamId: NO_SELECTED_TEAM_ID, uoaIdentity, userId })(ticket),
  })
  return { ...page, data: await projectTicketActors(prisma, data, { organizationId, teamId, viewerUserId: userId,
    personNames: organizationPersonNames(prisma, { organizationId, teamId, uoaIdentity }, personDisplays) }) }
}
export const listAssignableUsers = listAssignableProjectTaskUsers
export const isValidTransition = isProjectTaskTransitionValid
export const setTaskIteration = setProjectTaskIteration
export const transitionTask = (
  prisma: PrismaClient,
  input: Parameters<typeof transitionProjectTask>[1],
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission,
) => transitionProjectTask(prisma, input, createBoardSourceWriteBack({ prisma, encryptionSecret, humanAuthority }))

/**
 * The three mutations a source can own take the write-back collaborator. It is
 * built once per request from the shared adapter registry, so a person's drag
 * and the personal assistant's `ticket_move` reach the provider the same way
 * and get the same refusal.
 */
export const moveTaskToColumn = (
  prisma: PrismaClient,
  input: Parameters<typeof moveProjectTaskToColumn>[1],
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission,
) =>
  moveProjectTaskToColumn(
    prisma,
    input,
    createBoardSourceWriteBack({ prisma, encryptionSecret, humanAuthority }),
  )

export const updateTask = (
  prisma: PrismaClient,
  input: Parameters<typeof updateProjectTask>[1],
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission,
) =>
  updateProjectTask(prisma, input, createBoardSourceWriteBack({ prisma, encryptionSecret, humanAuthority }))

export const createHumanTask = async (
  prisma: PrismaClient,
  input: Omit<CreateProjectTaskInput, 'assignmentAttention'>,
) => createProjectTask(prisma, { ...input, assignmentAttention: createProjectTaskAssignmentAttention })

export const assignTask = async (
  prisma: PrismaClient,
  input: Parameters<typeof assignProjectTask>[1],
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission,
) =>
  assignProjectTask(
    prisma,
    { rosterDeps: { assuranceResolver: humanAuthority?.assuranceResolver }, ...input,
      assignmentAttention: createProjectTaskAssignmentAttention },
    createBoardSourceWriteBack({ prisma, encryptionSecret, humanAuthority }),
  )

export const archiveDoneTasks = async (
  prisma: PrismaClient,
  input: Parameters<typeof archiveProjectDoneTasks>[1],
) => archiveProjectDoneTasks(prisma, input)

import type { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext, TaskDependencies, UoaSessionIdentity } from '@nessie/schemas'
import {
  archiveProjectDoneTasks,
  assignProjectTask,
  countOpenDependencies,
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
  moveProjectTaskToColumn,
  projectTaskVisibilityFor,
  projectTaskVisibilityWhere,
  readTaskDependencies,
  resolveProjectTaskDetailPlacement,
  setProjectTaskIteration,
  transitionProjectTask,
  updateProjectTask,
  withBoardEpics,
  canModifyProject, linearReadableProjectIds,
  type CreateProjectTaskInput,
  type DependencyReader,
  type ProjectTaskUpdateFields,
  type ProjectTaskRecord,
  type ProjectTaskVisibility,
  type TicketReadable,
  type TicketSearchFilters,
  type LivePersonDisplayResolver,
} from '@nessie/team-admin'

import { canUserReadRunDerivedRecord, filterReadableRunDerivedIds, runIsSearchSafe } from './run-derived-read.js'
import { organizationPersonNames } from './organization-person-names.js'
import { requestAdmissionFactsOf } from './request-admission-cache.js'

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
export const taskReadableBy = (
  prisma: PrismaClient,
  viewer: TaskViewer,
  preloadedRunIds?: ReadonlySet<string>,
  preloadedCheckedRunIds?: ReadonlySet<string>,
): TicketReadable => {
  const cache = new Map<string, Promise<boolean>>()
  return (ticket) => {
    if (!ticket.runId) return Promise.resolve(true)
    if (preloadedCheckedRunIds?.has(ticket.runId)) {
      return Promise.resolve(preloadedRunIds?.has(ticket.runId) ?? false)
    }
    const existing = cache.get(ticket.runId)
    if (existing) return existing
    const check = canUserReadRunDerivedRecord(prisma, {
      organizationId: viewer.organizationId, sourceActor: viewer.sourceActor,
      runId: ticket.runId,
      uoaIdentity: viewer.uoaIdentity,
      userId: viewer.userId,
    })
    cache.set(ticket.runId, check)
    return check
  }
}

export const preloadTaskReadability = async (
  prisma: PrismaClient,
  viewer: TaskViewer,
  tickets: readonly { runId: string | null }[],
): Promise<TicketReadable> => {
  const runIds = [...new Set(tickets.flatMap((ticket) => ticket.runId ? [ticket.runId] : []))]
  if (runIds.length === 0) return taskReadableBy(prisma, viewer)
  const allowed = await filterReadableRunDerivedIds(prisma, {
    organizationId: viewer.organizationId,
    sourceActor: viewer.sourceActor,
    runIds,
    uoaIdentity: viewer.uoaIdentity,
    userId: viewer.userId,
  })
  return taskReadableBy(prisma, viewer, allowed, new Set(runIds))
}

/** Who asks for the tickets at the other end of a dependency: each is admitted on its own. */
const dependencyReaderOf = (
  prisma: PrismaClient, viewer: TaskViewer, visibility: ProjectTaskVisibility,
): DependencyReader => ({
  visible: { organizationId: viewer.organizationId, AND: [projectTaskVisibilityWhere(visibility)] },
  isReadable: taskReadableBy(prisma, viewer),
})

/** What a readable ticket waits for and what waits for it, as this viewer may read each. */
export const readTaskDependenciesFor = async (
  prisma: PrismaClient, taskId: string, viewer: TaskViewer, visibility: TaskVisibility | undefined,
): Promise<TaskDependencies> => visibility
  ? readTaskDependencies(prisma, taskId, dependencyReaderOf(prisma, viewer, visibility))
  : { dependencies: [], blocking: [] }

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
  const viewer = {
    organizationId, teamId: visibility?.teamId ?? NO_SELECTED_TEAM_ID, uoaIdentity, userId,
    sourceActor: visibility?.sourceActor,
  }
  const isReadable = await preloadTaskReadability(prisma, viewer, tasks)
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
  const admitted = requestAdmissionFactsOf(viewer.sourceActor)
  const viewerIsGuest = admitted && admitted.teamId === viewer.teamId && admitted.userId === viewer.userId
    ? admitted.isGuest
    : undefined
  const projectViewer = {
    ...viewer,
    isOrganizationAdmin: viewer.isOrganizationAdmin ?? false,
    ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
  }
  const canonical = board.managedSourceId ? await linearReadableProjectIds(prisma, board.id, projectViewer) : undefined
  const editable = canonical ? await Promise.all(canonical.map(async projectId => ({ projectId,
    edit: await canModifyProject(prisma, projectViewer, projectId) }))) : undefined
  const [{ tasks, truncated }, home, taskVisibility] = await Promise.all([
    listBoardTasks(prisma, board, { ...options,
      ...(canonical ? { accessibleProjectIds: canonical } : {}) }),
    prisma.project.findUnique({ where: { id: board.projectId }, select: { archivedAt: true } }),
    projectTaskVisibilityFor(prisma, projectViewer),
  ])
  for (const task of tasks) {
    if (editable) task.viewerCanEdit = editable.some(row => row.projectId === task.projectId && row.edit)
    if (home?.archivedAt) task.viewerCanEdit = false
  }
  const isReadable = await preloadTaskReadability(prisma, viewer, tasks)
  const readable = await Promise.all(tasks.map(isReadable))
  const visible = tasks.filter((_, index) => readable[index])
  const homes = new Map<string, typeof visible>()
  for (const task of visible) {
    const home = task.boardId ?? board.id
    homes.set(home, [...(homes.get(home) ?? []), task])
  }
  const [groups, openDependencies, personNames] = await Promise.all([
    Promise.all([...homes].map(async ([homeId, cards]) => {
      const home = homeId === board.id ? board : await loadEpicBoard(prisma, homeId)
      return home
        ? withBoardEpics(prisma, home, cards, {
            isReadable,
            preloadedFromBoard: !board.managedSourceId && homeId === board.id,
          })
        : { tasks: [], epics: [] }
    })),
    countOpenDependencies(prisma, visible.map(card => card.id), dependencyReaderOf(
      prisma, viewer, taskVisibility)),
    (() => {
      const actorIds = [...new Set(visible.flatMap((task) => [
        ...(task.assigneeUserId ? [task.assigneeUserId] : []),
        ...(task.ownerUserId ? [task.ownerUserId] : []),
      ]))]
      return actorIds.length > 0
        ? organizationPersonNames(prisma, viewer, viewer.personDisplays)(actorIds)
        : Promise.resolve(new Map<string, string | null>())
    })(),
  ])
  const projected = new Map(groups.flatMap(group => group.tasks).map(task => [task.id, task]))
  const cards = visible.flatMap(task => projected.has(task.id) ? [projected.get(task.id)!] : [])
  const epics = groups.flatMap(group => group.epics)
  const shown = await projectTicketActors(prisma, cards, {
    organizationId: viewer.organizationId, teamId: viewer.teamId, viewerUserId: viewer.userId,
    personNames: async () => personNames,
  })
  return {
    tasks: shown.map(card => ({ ...card, openDependencyCount: openDependencies.get(card.id) ?? 0 })),
    truncated, epics,
  }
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
  const viewer: TaskViewer = {
    organizationId, teamId: visibility?.teamId ?? NO_SELECTED_TEAM_ID, uoaIdentity, userId,
    sourceActor: visibility?.sourceActor,
  }
  const [project, placement, dependencies] = await Promise.all([
    task.projectId
      ? prisma.project.findUnique({ where: { id: task.projectId }, select: { archivedAt: true } })
      : Promise.resolve(null),
    describeTaskPlacement(prisma, task, viewer),
    readTaskDependenciesFor(prisma, task.id, viewer, visibility),
  ])
  return {
    ...task,
    viewerCanEdit: task.viewerCanEdit && !project?.archivedAt,
    ...placement,
    ...dependencies,
  }
}

/**
 * The person's ticket list with filters (pickers, an epic's tickets, the
 * search box's ticket section until it reads `GET /api/v1/messaging/search`, and
 * `nessie_task_search`). It deliberately accepts only the caller's entitled
 * project ids in the selected team: generic task visibility also includes
 * projectless and personally owned work, neither of which has this surface's
 * promised board doorway. Text is matched by the shared ticket matcher inside
 * its own admitted query; run-derived rows take the same disclosure decision
 * as list/detail before their title or provider key reaches the browser.
 */
export const searchTasksForUser = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: TicketSearchFilters,
  viewer: { accessibleProjectIds: string[]; isOrganizationAdmin: boolean },
  cursorSecret: string,
  userId: string,
  uoaIdentity: UoaSessionIdentity | undefined,
  teamId: string,
  personDisplays: LivePersonDisplayResolver | undefined,
  /** The agent credential a paired program searches with; its cursors continue for it alone. */
  credentialId?: string,
  /** `'any'` ranks by distinct-word coverage for agents and MCP; `'all'` keeps a picker requiring every word. */
  textMode: 'any' | 'all' = 'all',
) => {
  // Managed board membership and its canonical access predicate apply before paging.
  const canonical = filters.boardId ? await linearReadableProjectIds(prisma, filters.boardId, {
    organizationId, userId, teamId, isOrganizationAdmin: viewer.isOrganizationAdmin }) : undefined
  const options = {
    projectIds: canonical ?? viewer.accessibleProjectIds,
    teamId,
    viewer: userId,
    textMode,
    continuation: { secret: cursorSecret, userId, ...(credentialId ? { credentialId } : {}) },
    isReadable: async (task: ProjectTaskRecord) => (
      await runIsSearchSafe(prisma, { runId: task.runId, organizationId, teamId, viewer: userId })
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
  const page = await searchProjectTasks(prisma, organizationId, filters, options)
  // Once per page: a result's epic is named only when this viewer can read it.
  const data = await projectReadableParents(prisma, page.data, {
    isReadable: async (ticket) => (await runIsSearchSafe(prisma, {
      runId: ticket.runId, organizationId, teamId, viewer: userId }))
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
  updateProjectTask(
    prisma,
    { rosterDeps: { assuranceResolver: humanAuthority?.assuranceResolver }, ...input },
    createBoardSourceWriteBack({ prisma, encryptionSecret, humanAuthority }),
  )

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

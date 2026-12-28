import { Prisma, type PrismaClient } from '@prisma/client'
import {
  COLUMN_CATEGORIES,
  type BoardColumnSystemNameKey,
  type BoardFilter,
  type BoardRecord,
  type ColumnCategory,
  statusToCategory,
  BoardColumnStateBindingsSchema,
  linearIssueDestination,
  parseLinearBoardConfig,
} from '@nessie/schemas'

import {
  countTaskAttachments,
  mapProjectTaskWithContext,
  projectTaskInclude,
  type ProjectTaskRecord,
} from './project-task-records.js'
import { readLinearBoardProjection } from './linear-board-projection.js'
import type { BoardRef } from './task-labels.js'

/**
 * Which tasks a board holds, and where each one renders on it.
 *
 * A board *owns* its tasks (`Task.boardId`). Boards used to be N saved views
 * over one project pool, which meant every board of a project drew the same
 * cards — a "Dev" board beside "Board" showed the same ticket twice, and
 * nothing a person did on one board could make the two differ. Ownership is
 * what makes a second board worth creating; `boardTaskPoolWhere` is the one
 * place that decides which board a task belongs to.
 *
 * Placement within the board is still derived, never stored: `Task.status` is
 * the one lifecycle truth and a `TaskBoardPlacement` is a pin over it. The pin
 * is ignored once its column's category no longer matches the status — this
 * rule used to live in the client (`kanban-config.ts` `placeTask`), where a
 * card dragged into "In progress" that an agent run then completed stayed
 * drawn in "In progress" while its status was `done`.
 */

export type BoardTaskRecord = ProjectTaskRecord & {
  /** The column this task renders in on this board; null ⇒ Archived strip. */
  columnId: string | null
  /** Explicit order within the column; null ⇒ ordered by `updatedAt desc`. */
  position: number | null
}

export type BoardPlacement = { columnId: string; position: number | null } | null

/** The concrete board and column an entitled task detail opens in. */
export type TaskBoardDetailPlacement = {
  boardId: string
  columnId: string | null
  position: number | null
} | null

type PlacementPin = { columnId: string; position: number }

/**
 * The shape the rule needs from a column. Structural rather than
 * `Pick<BoardColumnRecord, …>` so a narrow Prisma `select` satisfies it
 * without first being mapped into a branded record.
 */
export type PlacementColumn = { id: string; category: string; position: number }

const byPosition = (a: PlacementColumn, b: PlacementColumn) => a.position - b.position

/**
 * The board's columns of one category, in display order.
 */
const columnsOfCategory = (
  columns: readonly PlacementColumn[],
  category: string,
): PlacementColumn[] => columns.filter((column) => column.category === category).sort(byPosition)

/**
 * The stage a board shows work that is at a stage this board does not model.
 *
 * A board need not carry all four categories — three columns is a normal
 * board — but now that the board *owns* the task, "no column of this category"
 * can no longer mean "not on this board": the card would exist nowhere. So it
 * falls back to the nearest stage the board does model, preferring an earlier
 * one so a board never claims work is further along than it is.
 */
const nearestColumn = (
  columns: readonly PlacementColumn[],
  category: ColumnCategory,
): PlacementColumn | undefined => {
  const index = COLUMN_CATEGORIES.indexOf(category)
  if (index < 0) return undefined
  const earlier = COLUMN_CATEGORIES.slice(0, index).reverse()
  const later = COLUMN_CATEGORIES.slice(index + 1)
  for (const candidate of [...earlier, ...later]) {
    const column = columnsOfCategory(columns, candidate)[0]
    if (column) return column
  }
  return undefined
}

/**
 * The rule itself, over already-loaded data so it stays pure and testable.
 * The caller has already decided the task belongs to this board.
 *
 * - Archived work (`failed`, `cancelled`) belongs to no column on any board.
 * - A pin whose column has drifted out of the task's category is ignored, not
 *   honoured.
 * - A category this board has no column for falls back to `nearestColumn`, so
 *   the board's own work is always somewhere a person can see it.
 */
export const resolveBoardPlacement = (
  task: { status: string; archivedAt: Date | string | null },
  columns: readonly PlacementColumn[],
  pin: PlacementPin | undefined,
): BoardPlacement => {
  if (task.archivedAt) return null
  const category = statusToCategory(task.status)
  if (!category) return null

  const ofCategory = columnsOfCategory(columns, category)
  if (ofCategory.length === 0) {
    const nearest = nearestColumn(columns, category)
    return nearest ? { columnId: nearest.id, position: null } : null
  }

  if (pin) {
    const pinned = ofCategory.find((column) => column.id === pin.columnId)
    if (pinned) return { columnId: pinned.id, position: pin.position }
  }
  const first = ofCategory[0]
  return first ? { columnId: first.id, position: null } : null
}

type DetailTask = {
  id: string
  projectId: string | null
  boardId: string | null
  status: string
  archivedAt: string | Date | null
}
type DetailDatabase = Pick<Prisma.TransactionClient, 'board' | 'taskBoardPlacement'>
const detailBoard = {
  id: true, managedSourceId: true, managedSource: { select: { linearBoardConfig: true } },
  columns: { select: { id: true, category: true, position: true, stateBindings: true } },
} satisfies Prisma.BoardSelect
const detailPin = {
  columnId: true, position: true, sourceId: true,
  task: { select: { externalLink: { select: { sourceId: true, remoteStateId: true,
    remoteProjectKnown: true, remoteProjectId: true } } } },
} satisfies Prisma.TaskBoardPlacementSelect

const detailPlacement = (
  task: DetailTask,
  board: Prisma.BoardGetPayload<{ select: typeof detailBoard }>,
  pin: Prisma.TaskBoardPlacementGetPayload<{ select: typeof detailPin }> | null,
): NonNullable<TaskBoardDetailPlacement> => {
  const config = parseLinearBoardConfig(board.managedSource?.linearBoardConfig)
  if (board.managedSourceId && config) {
    const link = pin?.task.externalLink
    const route = link?.remoteProjectKnown ? linearIssueDestination(config, link.remoteProjectId) : null
    const exact = link?.remoteProjectKnown && link.sourceId === board.managedSourceId
      && pin?.sourceId === link.sourceId
      && route?.projectId === task.projectId && route.boardId === board.id
      && board.columns.some(column => column.id === pin.columnId
        && BoardColumnStateBindingsSchema.parse(column.stateBindings).some(binding =>
          binding.sourceId === link.sourceId && binding.externalStateId === link.remoteStateId))
    return { boardId: board.id, columnId: exact ? pin!.columnId : null, position: exact ? pin!.position : null }
  }
  const placement = resolveBoardPlacement(task, board.columns, pin ?? undefined)
  return {
    boardId: board.id,
    columnId: placement?.columnId ?? null,
    position: placement?.position ?? null,
  }
}

/**
 * Resolve the board and column for a task detail route.
 *
 * This deliberately shares the board-listing placement rule. A task whose
 * explicit board has disappeared is unresolved; it must never be shown in a
 * neighbouring board just because that is the project's default. `boardId:
 * null` is the established default-board contract.
 */
export const resolveProjectTaskDetailPlacement = async (
  prisma: DetailDatabase, task: DetailTask,
): Promise<TaskBoardDetailPlacement> => {
  if (!task.projectId) return null
  const board = await prisma.board.findFirst({
    where: { projectId: task.projectId, ...(task.boardId ? { id: task.boardId } : { isDefault: true }) },
    select: detailBoard,
  })
  if (!board) return null
  const pin = await prisma.taskBoardPlacement.findUnique({
    where: { taskId_boardId: { taskId: task.id, boardId: board.id } }, select: detailPin,
  })
  return detailPlacement(task, board, pin)
}

/** Names for an admitted page of tickets, with the same pin and Linear rules as a single ticket. */
export const readTaskBoardLocations = async (prisma: DetailDatabase, tasks: readonly DetailTask[]) => {
  const locations = new Map<string, {
    board: { id: string; name: string }
    column: string | null
    /** Set while the column keeps its seeded name, which an app translates. */
    columnSystemNameKey: BoardColumnSystemNameKey | null
  }>()
  const filters = tasks.flatMap(task => task.projectId
    ? [{ projectId: task.projectId, ...(task.boardId ? { id: task.boardId } : { isDefault: true }) }] : [])
  if (!filters.length) return locations
  const boards = await prisma.board.findMany({
    where: { OR: filters },
    select: { ...detailBoard, projectId: true, isDefault: true, name: true,
      columns: { select: { ...detailBoard.columns.select, name: true, systemNameKey: true } } },
  })
  const explicit = new Map(boards.map(board => [board.id, board]))
  const defaults = new Map(boards.filter(board => board.isDefault).map(board => [board.projectId, board]))
  const placed = tasks.flatMap(task => {
    if (!task.projectId) return []
    const board = task.boardId ? explicit.get(task.boardId) : defaults.get(task.projectId)
    return board?.projectId === task.projectId ? [{ task, board }] : []
  })
  if (!placed.length) return locations
  const pins = await prisma.taskBoardPlacement.findMany({
    where: { OR: placed.map(({ task, board }) => ({ taskId: task.id, boardId: board.id })) },
    select: { ...detailPin, taskId: true },
  })
  const byTask = new Map(pins.map(pin => [pin.taskId, pin]))
  for (const { task, board } of placed) {
    const { columnId } = detailPlacement(task, board, byTask.get(task.id) ?? null)
    const column = board.columns.find(entry => entry.id === columnId)
    locations.set(task.id, {
      board: { id: board.id, name: board.name },
      column: column?.name ?? null,
      columnSystemNameKey: column?.systemNameKey ?? null,
    })
  }
  return locations
}

/** The same home column before and after a person links a ticket. Pass only
 * the page the viewer can read, never the unfiltered search candidates. */
export const withTaskBoardColumns = async <T extends DetailTask>(prisma: DetailDatabase, tasks: readonly T[]) => {
  const locations = await readTaskBoardLocations(prisma, tasks.filter(task => !task.archivedAt))
  return tasks.map(task => {
    const location = locations.get(task.id)
    return {
      ...task,
      columnName: location?.column ?? null,
      columnSystemNameKey: location?.columnSystemNameKey ?? null,
    }
  })
}

/**
 * The board a task's labels live on: its own, or the project's default.
 * Null for a projectless task, and for a project with no boards at all —
 * nothing can show a label there, so nothing may carry one.
 *
 * A task is on exactly one board (`Task.boardId`, null ⇒ the default), which
 * is why "the ticket's labels" and "its board's labels" are the same set.
 */
export const resolveTaskHomeBoard = async (
  db: Pick<Prisma.TransactionClient, 'board'>,
  task: { projectId: string | null; boardId: string | null },
): Promise<BoardRef | null> => {
  if (!task.projectId) return null
  return db.board.findFirst({
    where: {
      projectId: task.projectId,
      ...(task.boardId ? { id: task.boardId } : { isDefault: true }),
    },
    select: { id: true, projectId: true, organizationId: true },
  })
}

/**
 * The board a ticket is on as a write about to change it sees it: its row
 * locked first — the order every task write takes, the project row coming
 * after through `tasks_protect_archived_board` — then its home board resolved.
 * A default-board change materialises `boardId: null` tickets under the
 * project lock, which waits on this row, so the two reads cannot disagree.
 */
export const lockTaskHomeBoard = async (
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<{ boardId: string | null; home: BoardRef | null }> => {
  const [row] = await tx.$queryRaw<{ project_id: string | null; board_id: string | null }[]>`
    SELECT project_id, board_id FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE
  `
  if (!row) return { boardId: null, home: null }
  return {
    boardId: row.board_id,
    home: await resolveTaskHomeBoard(tx, { projectId: row.project_id, boardId: row.board_id }),
  }
}

/**
 * The tasks one board holds.
 *
 * `Task.boardId` names the board; `null` is "the project's default board", so
 * every task written by something that knows nothing about boards — an agent
 * run, a trigger, an inbound email — lands on the board the project opens on.
 * External sync uses its source's fixed board. Removal explicitly deletes,
 * archives or moves the entire pool before the board can disappear.
 */
export const boardTaskPoolWhere = (board: {
  id: string
  isDefault: boolean
}): Prisma.TaskWhereInput =>
  board.isDefault ? { OR: [{ boardId: board.id }, { boardId: null }] } : { boardId: board.id }

/**
 * Every task this board owns, placed into its columns.
 *
 * Archived work comes back with `columnId: null` so the board's existing
 * Archived strip keeps rendering; a scrum board is narrowed to one iteration
 * by the caller, because iterations are a project-level time box that any
 * board may or may not care about. The board's `filter` still narrows — it now
 * narrows the board's own tasks rather than the whole project's.
 */
export const listBoardTasks = async (
  prisma: PrismaClient,
  board: BoardRecord,
  options: { limit: number; iterationId?: string | null; accessibleProjectIds?: readonly string[] },
): Promise<{ tasks: BoardTaskRecord[]; truncated: boolean }> => {
  const managed = board.managedSourceId ? await readLinearBoardProjection(prisma, board.id,
    options.accessibleProjectIds) : null
  const tasks = await prisma.task.findMany({
    where: {
      ...(managed ? {} : { projectId: board.projectId }),
      ...(options.iterationId !== undefined
        ? { iterationId: options.iterationId }
        : {}),
      AND: [managed?.where ?? boardTaskPoolWhere(board), boardFilterWhere(board.filter)],
    },
    include: projectTaskInclude,
    orderBy: { updatedAt: 'desc' },
    take: options.limit + 1,
  })
  const truncated = tasks.length > options.limit
  const page = truncated ? tasks.slice(0, options.limit) : tasks
  if (page.length === 0) return { tasks: [], truncated }

  const pageIds = page.map((task) => task.id)
  // Cards show placement + paperclip counts; fetch both in one round trip.
  const [pins, attachmentCounts] = await Promise.all([
    prisma.taskBoardPlacement.findMany({
      where: { boardId: board.id, taskId: { in: pageIds } },
      select: { taskId: true, columnId: true, position: true },
    }),
    countTaskAttachments(prisma, pageIds),
  ])
  const pinByTask = new Map(pins.map((pin) => [pin.taskId, pin]))
  const mapProjectTask = (task: (typeof page)[number]) =>
    mapProjectTaskWithContext(task, { attachmentCount: attachmentCounts.get(task.id) ?? 0 })

  const placed: BoardTaskRecord[] = []
  for (const task of page) {
    const pin = pinByTask.get(task.id)
    if (managed && pin && board.columns.some(column => column.id === pin.columnId)) {
      placed.push({ ...mapProjectTask(task), columnId: pin.columnId, position: pin.position })
      continue
    }
    const archived = Boolean(task.archivedAt) || statusToCategory(task.status) === null
    if (archived) {
      placed.push({ ...mapProjectTask(task), columnId: null, position: null })
      continue
    }
    const placement = resolveBoardPlacement(task, board.columns, pinByTask.get(task.id))
    // Only a board with no columns at all leaves its own work unplaced, and
    // that board's surface says so. The card still comes back — under the
    // Archived strip rather than nowhere.
    if (!placement) {
      placed.push({ ...mapProjectTask(task), columnId: null, position: null })
      continue
    }
    placed.push({
      ...mapProjectTask(task),
      columnId: placement.columnId,
      position: placement.position,
    })
  }
  return { tasks: orderForRender(placed), truncated }
}

/**
 * The connected sources represented by a non-default board's complete task
 * pool. This deliberately has no render limit: the source strip must not lose
 * a source only because its first linked card falls after the board's 500-card
 * rendering cap.
 */
export const listBoardSourceIds = async (
  prisma: PrismaClient,
  board: BoardRecord,
  options: { iterationId?: string | null; accessibleProjectIds?: readonly string[] },
): Promise<string[]> => {
  const managed = board.managedSourceId ? await readLinearBoardProjection(prisma, board.id,
    options.accessibleProjectIds) : null
  const tasks = await prisma.task.findMany({
    where: {
      ...(managed ? {} : { projectId: board.projectId }),
      ...(options.iterationId !== undefined ? { iterationId: options.iterationId } : {}),
      externalLink: { isNot: null },
      AND: [managed?.where ?? boardTaskPoolWhere(board), boardFilterWhere(board.filter)],
    },
    select: { externalLink: { select: { sourceId: true } } },
  })
  return [...new Set(tasks.flatMap((task) => (task.externalLink ? [task.externalLink.sourceId] : [])))]
}

/**
 * Within each column: explicitly placed rows first, by their position, then
 * the rest in the `updatedAt desc` order they arrived in. Grouping keeps the
 * comparison a total order — sorting one flat array by a key that only exists
 * within a column is not one, and `Array.prototype.sort` is entitled to
 * scramble the result when it is handed an inconsistent comparator.
 */
export const orderForRender = (tasks: BoardTaskRecord[]): BoardTaskRecord[] => {
  const groups = new Map<string, BoardTaskRecord[]>()
  const order: string[] = []
  for (const task of tasks) {
    const key = task.columnId ?? '\u0000archived'
    let group = groups.get(key)
    if (!group) {
      group = []
      groups.set(key, group)
      order.push(key)
    }
    group.push(task)
  }
  return order.flatMap((key) => {
    const group = groups.get(key) ?? []
    const positioned = group
      .filter((task) => task.position !== null)
      .sort((a, b) => (a.position as number) - (b.position as number))
    const unpositioned = group.filter((task) => task.position === null)
    return [...positioned, ...unpositioned]
  })
}

/**
 * The board's filter as a Prisma `where` fragment.
 *
 * A `select` value is one option id and a `multi_select` value is an array of
 * them, so one containment test covers both: `field_values @> {"<id>": "<opt>"}`
 * matches the scalar and `field_values -> '<id>' ? '<opt>'` the array. Prisma's
 * JSON filters express exactly these two, and the `tasks_field_values_gin`
 * index serves them.
 */
export const boardFilterWhere = (filter: BoardFilter): Prisma.TaskWhereInput => {
  const clauses: Prisma.TaskWhereInput[] = []

  // `native` is "has no external link"; a list of ids is "linked to one of
  // these". `all` narrows nothing, which is why it is the default.
  if (filter.sources === 'native') {
    clauses.push({ externalLink: { is: null } })
  } else if (Array.isArray(filter.sources)) {
    clauses.push({ externalLink: { is: { sourceId: { in: filter.sources } } } })
  }

  if (filter.field) {
    const { fieldId, optionIds } = filter.field
    clauses.push({
      OR: optionIds.flatMap((optionId) => [
        { fieldValues: { path: [fieldId], equals: optionId } },
        { fieldValues: { path: [fieldId], array_contains: optionId } },
      ]),
    })
  }

  return clauses.length === 0 ? {} : { AND: clauses }
}

/** Materialize one column's order without changing ticket fields or lifecycle events. */
export const writeBoardColumnOrder = async (
  tx: Prisma.TransactionClient, boardId: string, columnId: string, ordered: readonly string[],
): Promise<void> => {
  if (!ordered.length) return
  const values = Prisma.join(ordered.map((taskId, position) =>
    Prisma.sql`(${taskId}::uuid, ${boardId}::uuid, ${columnId}::uuid, ${position}::int, now())`))
  await tx.$executeRaw`
    INSERT INTO "task_board_placements" ("task_id", "board_id", "column_id", "position", "updated_at")
    VALUES ${values}
    ON CONFLICT ("task_id", "board_id")
    DO UPDATE SET "column_id" = EXCLUDED."column_id", "position" = EXCLUDED."position", "updated_at" = now()
  `
}

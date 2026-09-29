import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  DEFAULT_LABEL_COLOR,
  normalizeLabelName,
  type TaskTypeIcon,
  type TaskTypeRecord,
  type TaskTypeRole,
  type TaskTypeSystemKey,
} from '@nessie/schemas'

import { resolveTaskHomeBoard } from './board-placement.js'
import { mapTaskTypeSummary, taskTypeSummarySelect } from './project-task-records.js'
import { isUuid } from './task-access.js'
import type { BoardRef } from './task-labels.js'

/**
 * A board's ticket types (docs/standards/ticket-types-and-epics.md).
 *
 * A type belongs to one board, as a label does: its name is unique on that
 * board by `normalizeLabelName`, and the same name on two boards is two types.
 * A ticket's type is its home board's (`resolveTaskHomeBoard`) — the writer's
 * rule, kept here rather than by a foreign key, because a default-board
 * ticket has no `boardId` to compose one with. `role` is fixed at creation;
 * every type a door makes today is `standard`, and only the seeded Epic is an
 * `epic`.
 *
 * Every function is the one the route, the MCP tool and the worker builtin
 * all call. Following a moved ticket and a removed board lives beside it in
 * `task-type-rehome.ts`.
 */

type Db = PrismaClient | Prisma.TransactionClient

/** The order a board's types are listed, picked and reordered in. */
export const TASK_TYPE_ORDER = [
  { position: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
] satisfies Prisma.TaskTypeOrderByWithRelationInput[]

const typeSelect = {
  ...taskTypeSummarySelect,
  boardId: true,
  position: true,
} satisfies Prisma.TaskTypeSelect

type TypeRow = Prisma.TaskTypeGetPayload<{ select: typeof typeSelect }>

const mapTaskType = (row: TypeRow, taskCount: number): TaskTypeRecord => ({
  ...mapTaskTypeSummary(row)!,
  boardId: row.boardId,
  position: row.position,
  taskCount,
})

/** The three types every new board starts with (and every board the migration found). */
export const DEFAULT_BOARD_TASK_TYPES: readonly {
  name: string
  systemNameKey: TaskTypeSystemKey
  role: TaskTypeRole
  color: string
  icon: TaskTypeIcon
}[] = [
  { name: 'Bug', systemNameKey: 'bug', role: 'standard', color: '#ef4444', icon: 'bug' },
  { name: 'Feature', systemNameKey: 'feature', role: 'standard', color: '#22c55e', icon: 'feature' },
  { name: 'Epic', systemNameKey: 'epic', role: 'epic', color: '#8b5cf6', icon: 'epic' },
]

export type TaskTypeError =
  | { error: 'TYPE_NOT_FOUND' }
  | { error: 'TYPE_NAME_TAKEN'; existing: TaskTypeRecord }
  | {
      error: 'TYPE_REPLACEMENT_INVALID'
      /** Epics of the deleted type that hold tickets: only another epic type can replace it (H6). */
      epicsWithChildren?: number
      /** Tickets of the deleted type that sit in an epic: an epic type cannot replace it (H3). */
      ticketsWithParent?: number
    }
  | { error: 'BOARD_ARCHIVED' }

export const isTaskTypeError = (value: unknown): value is TaskTypeError =>
  typeof value === 'object' && value !== null && 'error' in value

/** A requested type that is not a type of the ticket's home board. */
export type TaskTypeSetError = { error: 'TYPE_NOT_ON_BOARD'; typeId: string }

const withCounts = { ...typeSelect, _count: { select: { tasks: true } } } satisfies Prisma.TaskTypeSelect

/**
 * One board's types, in order, each with how many tickets carry it — and, of
 * an epic type, how many of its epics hold tickets, which only another epic
 * type may replace on delete (H6).
 */
export const listBoardTaskTypes = async (db: Db, boardId: string): Promise<TaskTypeRecord[]> => {
  if (!isUuid(boardId)) return []
  const rows = await db.taskType.findMany({ where: { boardId }, select: withCounts, orderBy: TASK_TYPE_ORDER })
  const epicTypeIds = rows.filter((row) => row.role === 'epic').map((row) => row.id)
  const holding = epicTypeIds.length === 0
    ? []
    : await db.task.groupBy({
        by: ['typeId'],
        where: { typeId: { in: epicTypeIds }, childTasks: { some: {} } },
        _count: { _all: true },
      })
  const holdingByType = new Map(holding.map((row) => [row.typeId, row._count._all]))
  return rows.map((row) => ({
    ...mapTaskType(row, row._count.tasks),
    ...(row.role === 'epic' ? { epicsHoldingTickets: holdingByType.get(row.id) ?? 0 } : {}),
  }))
}

/** Several boards' types in one read, keyed by board — the tools' board structure. */
export const listTaskTypesForBoards = async (
  db: Db,
  boardIds: readonly string[],
): Promise<Map<string, TaskTypeRecord[]>> => {
  const ids = [...new Set(boardIds.filter(isUuid))]
  const byBoard = new Map<string, TaskTypeRecord[]>(ids.map((id) => [id, []]))
  if (ids.length === 0) return byBoard
  const rows = await db.taskType.findMany({
    where: { boardId: { in: ids } },
    select: withCounts,
    orderBy: TASK_TYPE_ORDER,
  })
  for (const row of rows) byBoard.get(row.boardId)?.push(mapTaskType(row, row._count.tasks))
  return byBoard
}

const findByName = (db: Db, boardId: string, name: string) =>
  db.taskType.findUnique({
    where: { boardId_normalizedName: { boardId, normalizedName: normalizeLabelName(name) } },
    select: withCounts,
  })

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

const isBoardArchived = async (db: Db, boardId: string): Promise<boolean> =>
  (await db.board.count({ where: { id: boardId, archivedAt: { not: null } } })) > 0

/** Where a new type goes: after the board's last. */
export const nextTaskTypePosition = async (db: Db, boardId: string): Promise<number> =>
  ((await db.taskType.aggregate({ where: { boardId }, _max: { position: true } }))._max.position ?? -1) + 1

/**
 * Add a type to a board, after its others. A name already taken on that board
 * (by normalised name) is refused with the existing type. Its role — a
 * standard ticket, or an epic that can hold tickets — is chosen here, once:
 * absent is `standard`, and nothing changes it later.
 */
export const createBoardTaskType = async (
  prisma: PrismaClient,
  board: BoardRef,
  input: { name: string; role?: TaskTypeRole; color?: string; icon: TaskTypeIcon; createdByUserId: string | null },
): Promise<TaskTypeRecord | TaskTypeError> => {
  if (await isBoardArchived(prisma, board.id)) return { error: 'BOARD_ARCHIVED' }
  const name = input.name.trim()
  const taken = await findByName(prisma, board.id, name)
  if (taken) return { error: 'TYPE_NAME_TAKEN', existing: mapTaskType(taken, taken._count.tasks) }
  try {
    const row = await prisma.taskType.create({
      data: {
        organizationId: board.organizationId,
        projectId: board.projectId,
        boardId: board.id,
        name,
        normalizedName: normalizeLabelName(name),
        role: input.role ?? 'standard',
        color: (input.color ?? DEFAULT_LABEL_COLOR).toLowerCase(),
        icon: input.icon,
        position: await nextTaskTypePosition(prisma, board.id),
        createdByUserId: input.createdByUserId,
      },
      select: typeSelect,
    })
    return mapTaskType(row, 0)
  } catch (error) {
    // Two creates raced; the loser is told the winner's type, as above.
    if (!isUniqueViolation(error)) throw error
    const winner = await findByName(prisma, board.id, name)
    if (!winner) throw error
    return { error: 'TYPE_NAME_TAKEN', existing: mapTaskType(winner, winner._count.tasks) }
  }
}

/**
 * Move one type to `position` among its board's types and renumber the rest,
 * in the caller's transaction. Positions are the list's order, so a gap left
 * by a deleted type never matters.
 */
const reorderBoardTaskType = async (
  tx: Prisma.TransactionClient,
  boardId: string,
  typeId: string,
  position: number,
): Promise<void> => {
  const siblings = await tx.taskType.findMany({
    where: { boardId },
    select: { id: true, position: true },
    orderBy: TASK_TYPE_ORDER,
  })
  const order = siblings.map((sibling) => sibling.id).filter((id) => id !== typeId)
  order.splice(Math.min(Math.max(position, 0), order.length), 0, typeId)
  const current = new Map(siblings.map((sibling) => [sibling.id, sibling.position]))
  for (const [index, id] of order.entries()) {
    if (current.get(id) !== index) await tx.taskType.update({ where: { id }, data: { position: index } })
  }
}

/**
 * Rename, recolour, re-mark or reorder one of a board's types. A rename is a
 * person's word replacing the built-in one, so it clears `systemNameKey` and
 * the name stops being translated. There is no role here: it never changes.
 */
export const updateBoardTaskType = async (
  prisma: PrismaClient,
  board: BoardRef,
  typeId: string,
  patch: { name?: string; color?: string; icon?: TaskTypeIcon; position?: number },
): Promise<TaskTypeRecord | TaskTypeError> => {
  if (!isUuid(typeId)) return { error: 'TYPE_NOT_FOUND' }
  const existing = await prisma.taskType.findFirst({
    where: { id: typeId, boardId: board.id },
    select: { id: true, name: true },
  })
  if (!existing) return { error: 'TYPE_NOT_FOUND' }
  if (await isBoardArchived(prisma, board.id)) return { error: 'BOARD_ARCHIVED' }
  const name = patch.name?.trim()
  const renamed = name !== undefined && name !== existing.name
  if (renamed) {
    const taken = await findByName(prisma, board.id, name)
    if (taken && taken.id !== typeId) {
      return { error: 'TYPE_NAME_TAKEN', existing: mapTaskType(taken, taken._count.tasks) }
    }
  }
  try {
    const row = await prisma.$transaction(async (tx) => {
      if (patch.position !== undefined) await reorderBoardTaskType(tx, board.id, typeId, patch.position)
      return tx.taskType.update({
        where: { id: typeId },
        data: {
          ...(renamed ? { name, normalizedName: normalizeLabelName(name), systemNameKey: null } : {}),
          ...(patch.color !== undefined ? { color: patch.color.toLowerCase() } : {}),
          ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        },
        select: withCounts,
      })
    })
    return mapTaskType(row, row._count.tasks)
  } catch (error) {
    if (!isUniqueViolation(error) || !renamed) throw error
    const winner = await findByName(prisma, board.id, name)
    if (!winner) throw error
    return { error: 'TYPE_NAME_TAKEN', existing: mapTaskType(winner, winner._count.tasks) }
  }
}

/**
 * Delete one of a board's types, re-pointing its tickets first to the chosen
 * replacement — another type of the same board — or to none. The choice is
 * the caller's and is never defaulted.
 *
 * One transaction holding the tickets of that type (locked in id order) and
 * then the project row: the order every task write already takes (the row,
 * then the project through `tasks_protect_archived_board`), so nothing can
 * give a ticket this type between the re-point and the delete. One audit row
 * says what happened; no ticket gets a `type_changed`, the way a label delete
 * writes no history.
 */
export const deleteBoardTaskType = async (
  prisma: PrismaClient,
  board: BoardRef,
  typeId: string,
  input: { replacementTypeId: string | null },
  actor: { userId: string | null },
): Promise<{ ok: true; ticketCount: number } | TaskTypeError> => {
  if (!isUuid(typeId)) return { error: 'TYPE_NOT_FOUND' }
  if (input.replacementTypeId !== null && !isUuid(input.replacementTypeId)) return { error: 'TYPE_REPLACEMENT_INVALID' }
  return prisma.$transaction(async (tx): Promise<{ ok: true; ticketCount: number } | TaskTypeError> => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE type_id = ${typeId}::uuid ORDER BY id FOR UPDATE`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM projects WHERE id = ${board.projectId}::uuid FOR UPDATE`)
    const type = await tx.taskType.findFirst({
      where: { id: typeId, boardId: board.id },
      select: { id: true, name: true, role: true },
    })
    if (!type) return { error: 'TYPE_NOT_FOUND' }
    if (await isBoardArchived(tx, board.id)) return { error: 'BOARD_ARCHIVED' }
    const replacement = input.replacementTypeId
    const replacingWith = replacement !== null && replacement !== typeId
      ? await tx.taskType.findFirst({ where: { id: replacement, boardId: board.id }, select: { role: true } })
      : null
    if (replacement !== null && !replacingWith) return { error: 'TYPE_REPLACEMENT_INVALID' }
    // The tree survives the re-point: an epic holding tickets stays an epic
    // (H6), and a ticket in an epic does not become one (H3).
    const becomesEpic = replacingWith?.role === 'epic'
    if (type.role === 'epic' && !becomesEpic) {
      const epicsWithChildren = await tx.task.count({ where: { typeId, childTasks: { some: {} } } })
      if (epicsWithChildren > 0) return { error: 'TYPE_REPLACEMENT_INVALID', epicsWithChildren }
    }
    if (becomesEpic) {
      const ticketsWithParent = await tx.task.count({ where: { typeId, parentTaskId: { not: null } } })
      if (ticketsWithParent > 0) return { error: 'TYPE_REPLACEMENT_INVALID', ticketsWithParent }
    }
    const { count } = await tx.task.updateMany({
      where: { typeId },
      // Tickets that become epics leave their sprints in the same write (H8).
      data: { typeId: replacement, ...(becomesEpic && type.role !== 'epic' ? { iterationId: null } : {}) },
    })
    await tx.taskType.delete({ where: { id: typeId } })
    await writeAuditEntryInTransaction(tx, {
      organizationId: board.organizationId,
      projectId: board.projectId,
      actorType: actor.userId ? 'user' : 'system',
      actorId: actor.userId ?? 'task-types',
      action: 'task_type.delete',
      resourceType: 'task_type',
      resourceId: typeId,
      outcome: 'success',
      requestId: randomUUID(),
      metadata: { typeId, name: type.name, replacementTypeId: replacement, ticketCount: count },
    })
    return { ok: true, ticketCount: count }
  })
}

/**
 * The type a project-wide caller names by id alone (the MCP type tools): its
 * board, or null when the id is not one of the project's types — or, with
 * `boardId`, not that board's.
 */
export const findProjectTaskTypeBoard = async (
  prisma: PrismaClient,
  projectId: string,
  typeId: string,
  boardId?: string | null,
): Promise<BoardRef | null> => {
  if (!isUuid(typeId) || (boardId && !isUuid(boardId))) return null
  const type = await prisma.taskType.findFirst({
    where: { id: typeId, projectId, ...(boardId ? { boardId } : {}) },
    select: { board: { select: { id: true, projectId: true, organizationId: true } } },
  })
  return type?.board ?? null
}

/**
 * Give a board its types, inside the transaction that creates it, so no
 * board is ever committed without them: the three built-ins, or — for a
 * board made from another — a copy of that board's own, in its order.
 */
export const seedBoardTaskTypes = async (
  tx: Prisma.TransactionClient,
  board: BoardRef,
  from?: { id: string } | null,
): Promise<void> => {
  const source = from
    ? await tx.taskType.findMany({
        where: { boardId: from.id },
        select: { name: true, systemNameKey: true, role: true, color: true, icon: true },
        orderBy: TASK_TYPE_ORDER,
      })
    : DEFAULT_BOARD_TASK_TYPES
  if (source.length === 0) return
  await tx.taskType.createMany({
    data: source.map((type, position) => ({
      organizationId: board.organizationId,
      projectId: board.projectId,
      boardId: board.id,
      name: type.name,
      normalizedName: normalizeLabelName(type.name),
      systemNameKey: type.systemNameKey,
      role: type.role,
      color: type.color,
      icon: type.icon,
      position,
    })),
    skipDuplicates: true,
  })
}

/**
 * Whether `typeId` may be a ticket's type: a type of the board the ticket is
 * on, or lands on — `boardId`, else the project's default. `null` (no type)
 * always may. A projectless ticket has no board and so no type.
 */
export const refuseTaskTypeOffBoard = async (
  db: Db,
  task: { projectId: string | null; boardId: string | null },
  typeId: string | null | undefined,
): Promise<TaskTypeSetError | null> => {
  if (typeId === undefined || typeId === null) return null
  if (!isUuid(typeId)) return { error: 'TYPE_NOT_ON_BOARD', typeId }
  const board = await resolveTaskHomeBoard(db, task)
  const found = board ? await db.taskType.count({ where: { id: typeId, boardId: board.id } }) : 0
  return found > 0 ? null : { error: 'TYPE_NOT_ON_BOARD', typeId }
}

/** Thrown inside a ticket write's transaction to roll it back as `TYPE_NOT_ON_BOARD`. */
class TaskTypeOffBoard extends Error {
  constructor(readonly typeId: string) {
    super('TYPE_NOT_ON_BOARD')
  }
}

/**
 * The check again, under the ticket's row lock, inside the write that sets
 * the type — the order every task `UPDATE` takes (its row, then the project).
 * A move to another board holds the same row lock, so the check and the write
 * see one board. Returns the type the ticket had, read under that lock.
 */
export const lockTaskForTypeChange = async (
  tx: Prisma.TransactionClient,
  taskId: string,
  typeId: string | null,
): Promise<{ previousTypeId: string | null }> => {
  const [row] = await tx.$queryRaw<{ project_id: string | null; board_id: string | null; type_id: string | null }[]>(
    Prisma.sql`SELECT project_id, board_id, type_id FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE`,
  )
  if (typeId !== null) {
    const refused = row
      ? await refuseTaskTypeOffBoard(tx, { projectId: row.project_id, boardId: row.board_id }, typeId)
      : { error: 'TYPE_NOT_ON_BOARD' as const, typeId }
    if (refused) throw new TaskTypeOffBoard(typeId)
  }
  return { previousTypeId: row?.type_id ?? null }
}

/**
 * Run a ticket write that sets a type, answering `TYPE_NOT_ON_BOARD` when the
 * check under the lock refused it, or when the type was deleted between the
 * check and the write (the foreign key catches that one).
 */
export const catchTaskTypeOffBoard = async <T>(
  typeId: string | null | undefined,
  write: () => Promise<T>,
): Promise<T | TaskTypeSetError> => {
  try {
    return await write()
  } catch (error) {
    if (error instanceof TaskTypeOffBoard) return { error: 'TYPE_NOT_ON_BOARD', typeId: error.typeId }
    const typeGone = typeId
      && error instanceof Prisma.PrismaClientKnownRequestError
      && error.code === 'P2003'
      && String(error.meta?.field_name ?? error.meta?.constraint ?? '').includes('type_id')
    if (typeGone) return { error: 'TYPE_NOT_ON_BOARD', typeId }
    throw error
  }
}

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  type BoardColumnRecord,
  type BoardColumnStateBinding,
  BoardColumnStateBindingsSchema,
  type BoardFilter,
  BoardFilterSchema,
  type BoardRecord,
  type ColumnCategory,
  DEFAULT_BOARD_FILTER,
  DEFAULT_BOARD_NAME,
  parseBoardColumnId,
  parseBoardId,
  parseProjectId,
} from '@nessie/schemas'

import { endStandingPoliciesForScopeInTransaction } from './standing-policy-fences.js'
import { seedBoardTaskTypes } from './task-types.js'
import { withEditableBoardColumns } from './board-column-authority.js'

/**
 * Boards and their columns — the shared implementation behind the API routes,
 * project creation (clicked and from chat), and the personal assistant's
 * `ticket_board_read`.
 *
 * A board owns its tickets (`Task.boardId`, resolved by `boardTaskPoolWhere`)
 * and its own columns. Removal requires an explicit delete, archive, or move
 * disposition through board-lifecycle.ts; no default-board fallback decides it.
 */

export { DEFAULT_BOARD_NAME }

export const DEFAULT_BOARD_COLUMNS: {
  name: string
  category: ColumnCategory
  systemNameKey: 'todo' | 'in_progress' | 'review' | 'done'
}[] = [
  { name: 'To do', category: 'todo', systemNameKey: 'todo' },
  { name: 'In progress', category: 'in_progress', systemNameKey: 'in_progress' },
  { name: 'Review', category: 'review', systemNameKey: 'review' },
  { name: 'Done', category: 'done', systemNameKey: 'done' },
]

const defaultColumnRows = (organizationId: string) =>
  DEFAULT_BOARD_COLUMNS.map((column, index) => ({
    organizationId,
    name: column.name,
    systemNameKey: column.systemNameKey,
    category: column.category,
    position: index,
  }))

/**
 * Nested-create data for a project's default board, for use inside a
 * `prisma.project.create`. `projectId` is supplied by the parent create, so it
 * is omitted here — the same shape `defaultColumnCreateData` had before boards
 * existed.
 */
export const defaultBoardCreateData = (organizationId: string) => ({
  organizationId,
  name: DEFAULT_BOARD_NAME,
  systemNameKey: 'main' as const,
  isDefault: true,
  position: 0,
  columns: { create: defaultColumnRows(organizationId) },
})

export const lockBoardProject = async (tx: Prisma.TransactionClient, projectId: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`
}

/**
 * Give an existing project its default board when it has none, with the
 * board's ticket types in the same transaction. Idempotent, so project
 * creation, the bootstrap seed and the UOA team-target provisioner can all
 * call it.
 */
export const seedDefaultBoard = async (
  tx: Prisma.TransactionClient,
  project: { id: string; organizationId: string },
): Promise<void> => {
  if ((await tx.board.count({ where: { projectId: project.id, archivedAt: null } })) > 0) return
  const board = await tx.board.create({
    data: { projectId: project.id, ...defaultBoardCreateData(project.organizationId) },
    select: { id: true, projectId: true, organizationId: true },
  })
  await seedBoardTaskTypes(tx, board)
}

// ─── Reads ────────────────────────────────────────────────────────────────

const boardInclude = {
  columns: { orderBy: { position: 'asc' }, include: { _count: { select: { placements: true } } } },
} satisfies Prisma.BoardInclude

type BoardWithColumns = Prisma.BoardGetPayload<{ include: typeof boardInclude }>

const parseStateBindings = (value: unknown): BoardColumnStateBinding[] => {
  const parsed = BoardColumnStateBindingsSchema.safeParse(value)
  return parsed.success ? parsed.data : []
}

const parseFilter = (value: unknown): BoardFilter => {
  const parsed = BoardFilterSchema.safeParse(value)
  return parsed.success ? parsed.data : DEFAULT_BOARD_FILTER
}

export const mapBoardColumn = (column: {
  id: string
  boardId: string
  name: string
  iconEmoji: string | null
  systemNameKey: 'todo' | 'in_progress' | 'review' | 'done' | null
  category: ColumnCategory
  position: number
  stateBindings: unknown
  sourceStateRetired?: boolean
}): BoardColumnRecord => ({
  id: parseBoardColumnId(column.id),
  boardId: parseBoardId(column.boardId),
  name: column.name,
  iconEmoji: column.iconEmoji,
  systemNameKey: column.systemNameKey,
  category: column.category,
  position: column.position,
  stateBindings: parseStateBindings(column.stateBindings),
  ...(column.sourceStateRetired ? { sourceStateRetired: true } : {}),
})

export const mapBoard = (board: BoardWithColumns): BoardRecord => ({
  id: parseBoardId(board.id),
  projectId: parseProjectId(board.projectId),
  name: board.name,
  systemNameKey: board.systemNameKey,
  iconEmoji: board.iconEmoji,
  isDefault: board.isDefault,
  archivedAt: board.archivedAt?.toISOString() ?? null,
  position: board.position,
  filter: parseFilter(board.filter),
  managedSourceId: board.managedSourceId ?? null,
  createdAt: board.createdAt.toISOString(),
  columns: board.columns.filter(column => !board.managedSourceId || !column.sourceStateRetired
    || parseStateBindings(column.stateBindings).length > 0 || (column._count?.placements ?? 0) > 0).map(mapBoardColumn),
})

/**
 * Every board of a project, in display order, each with its columns. The one
 * read the board tab, project settings, the Overview section, the navigation
 * prewarm and `ticket_board_read` all share.
 *
 * Strictly read-only: discovery must not seed a board while inspecting setup.
 * Legacy callers that provision a board on first use still call `listBoards`.
 */
export const readExistingBoards = async (
  prisma: PrismaClient,
  project: { id: string; organizationId: string },
  archived = false,
  limit?: number,
): Promise<BoardRecord[]> => {
  const boards = await prisma.board.findMany({
    where: {
      projectId: project.id,
      organizationId: project.organizationId,
      archivedAt: archived ? { not: null } : null,
    },
    include: boardInclude,
    orderBy: { position: 'asc' },
    ...(limit === undefined ? {} : { take: limit }),
  })
  return boards.map(mapBoard)
}

/** Compatibility for callers that provision a default board on first use. */
export const listBoards = async (
  prisma: PrismaClient,
  project: { id: string; organizationId: string },
  archived = false,
): Promise<BoardRecord[]> => {
  let boards = await readExistingBoards(prisma, project, archived)
  if (boards.length === 0 && !archived) {
    await prisma.$transaction((tx) => seedDefaultBoard(tx, project))
    boards = await readExistingBoards(prisma, project)
  }
  return boards
}

/** The board a read with no `?board=` opens on, and the PA's implicit board. */
export const resolveDefaultBoard = (boards: BoardRecord[]): BoardRecord | null =>
  boards.find((board) => board.isDefault) ?? boards[0] ?? null

export const findBoard = async (
  prisma: Prisma.TransactionClient,
  projectId: string,
  boardId: string,
): Promise<BoardRecord | null> => {
  const board = await prisma.board.findFirst({
    where: { id: boardId, projectId },
    include: boardInclude,
  })
  return board ? mapBoard(board) : null
}

// ─── Board writes ─────────────────────────────────────────────────────────

export type BoardMutationError =
  | { error: 'BOARD_NOT_FOUND' | 'BOARD_ARCHIVED' | 'BOARD_TARGET_INVALID' }
  | { error: 'BOARD_LAST' }
  | { error: 'BOARD_DEFAULT_REPLACEMENT_REQUIRED' }
  | { error: 'COLUMN_NOT_FOUND' | 'COLUMN_MANAGED' }
  | { error: 'SOURCE_STATE_UNKNOWN'; detail: string }

const isError = <T>(value: T | BoardMutationError): value is BoardMutationError =>
  typeof value === 'object' && value !== null && 'error' in value

/** A column a new board is created with: its name, category and built-in key, if any. */
export type NewBoardColumn = {
  name: string
  category: ColumnCategory
  systemNameKey?: 'todo' | 'in_progress' | 'review' | 'done' | null
  iconEmoji?: string | null
  stateBindings?: Prisma.InputJsonValue
}

/**
 * A new board after the project's others, with its columns and ticket types,
 * in the caller's transaction: `createBoard` runs it in its own, a team's
 * starting set in the one that creates the team (`team-starting-set.ts`).
 */
export const createBoardInTransaction = async (
  tx: Prisma.TransactionClient,
  project: { id: string; organizationId: string },
  input: {
    name: string
    iconEmoji?: string | null
    columns?: readonly NewBoardColumn[]
    createdByUserId?: string
    /** The board whose ticket types the new one starts with; the built-in three otherwise. */
    copyTypesFromBoardId?: string
  },
): Promise<BoardWithColumns> => {
  const columns: Prisma.BoardColumnUncheckedCreateWithoutBoardInput[] = input.columns
    ? input.columns.map((column, index) => ({
        organizationId: project.organizationId,
        name: column.name,
        iconEmoji: column.iconEmoji ?? null,
        category: column.category,
        systemNameKey: column.systemNameKey ?? null,
        position: index,
        ...(column.stateBindings === undefined ? {} : { stateBindings: column.stateBindings }),
      }))
    : defaultColumnRows(project.organizationId)
  await lockBoardProject(tx, project.id)
  const last = await tx.board.aggregate({ where: { projectId: project.id }, _max: { position: true } })
  const position = (last._max.position ?? -1) + 1
  const created = await tx.board.create({
    data: {
      projectId: project.id,
      organizationId: project.organizationId,
      name: input.name,
      systemNameKey: null,
      iconEmoji: input.iconEmoji ?? null,
      position,
      createdByUserId: input.createdByUserId ?? null,
      columns: { create: columns },
    },
    include: boardInclude,
  })
  await seedBoardTaskTypes(tx, created, input.copyTypesFromBoardId ? { id: input.copyTypesFromBoardId } : null)
  return created
}

export const createBoard = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  project: { id: string; organizationId: string },
  input: {
    name: string
    iconEmoji?: string | null
    copyColumnsFromBoardId?: string
    createdByUserId?: string
  },
): Promise<BoardRecord | BoardMutationError> => {
  if ('$transaction' in prisma) return prisma.$transaction(tx => createBoard(tx, project, input))
  let columns: NewBoardColumn[] | undefined
  if (input.copyColumnsFromBoardId) {
    await lockBoardProject(prisma, project.id)
    const source = await prisma.board.findFirst({
      where: { id: input.copyColumnsFromBoardId, projectId: project.id },
      include: boardInclude,
    })
    if (!source) return { error: 'BOARD_NOT_FOUND' }
    // Column state bindings name a source attached to this project, so they
    // copy across boards unchanged.
    columns = source.columns.map((column) => ({
      name: column.name,
      iconEmoji: column.iconEmoji,
      category: column.category,
      systemNameKey: column.systemNameKey,
      stateBindings: column.stateBindings as Prisma.InputJsonValue,
    }))
  }
  const board = await createBoardInTransaction(prisma, project, {
    name: input.name,
    iconEmoji: input.iconEmoji,
    createdByUserId: input.createdByUserId,
    ...(columns ? { columns } : {}),
    ...(input.copyColumnsFromBoardId ? { copyTypesFromBoardId: input.copyColumnsFromBoardId } : {}),
  })
  return mapBoard(board)
}

export const updateBoard = async (
  prisma: PrismaClient,
  projectId: string,
  boardId: string,
  input: {
    name?: string
    // `null` clears the emoji, back to the shared board icon, so `undefined`
    // (absent) and `null` (cleared) have to stay distinguishable here.
    iconEmoji?: string | null
    filter?: BoardFilter
    position?: number
    isDefault?: true
  },
): Promise<BoardRecord | BoardMutationError> => {
  const existing = await prisma.board.findFirst({
    where: { id: boardId, projectId, archivedAt: null },
    select: { id: true, managedSourceId: true },
  })
  if (!existing) return { error: 'BOARD_NOT_FOUND' }
  if (input.isDefault && existing.managedSourceId) return { error: 'BOARD_TARGET_INVALID' }

  const board = await prisma.$transaction(async (tx) => {
    // One default per project is a partial unique index, so the demotion has
    // to happen before the promotion rather than beside it.
    if (input.isDefault) {
      // The task-table trigger takes the same project-row lock for every
      // project task written without an explicit board. Whichever transaction
      // gets this lock first defines whether the task belongs to the old or
      // new default; neither can slip through the materialization window.
      await tx.$queryRaw(Prisma.sql`
        SELECT "id"
        FROM "projects"
        WHERE "id" = ${projectId}::uuid
        FOR UPDATE
      `)
      const target = await tx.board.findUnique({ where: { id: boardId }, select: { managedSourceId: true } })
      if (!target || target.managedSourceId) return { error: 'BOARD_TARGET_INVALID' as const }
      const currentDefault = await tx.board.findFirst({
        where: { projectId, isDefault: true, NOT: { id: boardId } },
        select: { id: true },
      })
      if (currentDefault) {
        // `boardId: null` means the default board at write time. Materialise
        // that ownership before changing which board is the default, or old
        // tickets silently move to the newly promoted board. Apart from being
        // surprising, that becomes an audience change once boards can be
        // shared outside their source team.
        await tx.task.updateMany({
          where: { projectId, boardId: null },
          data: { boardId: currentDefault.id },
        })
      }
      await tx.board.updateMany({
        where: { projectId, isDefault: true, NOT: { id: boardId } },
        data: { isDefault: false },
      })
    }
    return tx.board.update({
      where: { id: boardId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.name !== undefined ? { systemNameKey: null } : {}),
        ...(input.iconEmoji !== undefined ? { iconEmoji: input.iconEmoji } : {}),
        ...(input.filter !== undefined
          ? { filter: input.filter as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
        ...(input.isDefault ? { isDefault: true } : {}),
      },
      include: boardInclude,
    })
  })
  return isError(board) ? board : mapBoard(board)
}

export { removeBoard } from './board-lifecycle.js'

// ─── Column writes ────────────────────────────────────────────────────────

export const createBoardColumn = async (
  prisma: PrismaClient,
  board: { id: string; organizationId: string },
  input: {
    name: string
    iconEmoji?: string | null
    category: ColumnCategory
    position?: number
    stateBindings?: BoardColumnStateBinding[]
  },
): Promise<BoardColumnRecord | BoardMutationError> => withEditableBoardColumns(prisma, board.id, async tx => {
  const position =
    input.position ??
    ((
      await tx.boardColumn.aggregate({
        where: { boardId: board.id },
        _max: { position: true },
      })
    )._max.position ?? -1) + 1
  const column = await tx.boardColumn.create({
    data: {
      boardId: board.id,
      organizationId: board.organizationId,
      name: input.name,
      iconEmoji: input.iconEmoji ?? null,
      systemNameKey: null,
      category: input.category,
      position,
      stateBindings: (input.stateBindings ?? []) as unknown as Prisma.InputJsonValue,
    },
  })
  return mapBoardColumn(column)
})

export const updateBoardColumn = async (
  prisma: PrismaClient,
  boardId: string,
  columnId: string,
  input: {
    name?: string
    iconEmoji?: string | null
    category?: ColumnCategory
    position?: number
    stateBindings?: BoardColumnStateBinding[]
  },
): Promise<BoardColumnRecord | BoardMutationError> => withEditableBoardColumns(prisma, boardId, async tx => {
  const existing = await tx.boardColumn.findFirst({
    where: { id: columnId, boardId },
    select: { id: true, category: true },
  })
  if (!existing) return { error: 'COLUMN_NOT_FOUND' as const }
  // A move is one transaction, not two position swaps whose intermediate
  // result can be read (or left behind after a failed second request).
  let position: number | undefined
  if (input.position !== undefined) {
    const ordered = await tx.boardColumn.findMany({
      where: { boardId },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { id: true, position: true },
    })
    const [moving] = ordered.splice(ordered.findIndex((column) => column.id === columnId), 1)
    position = Math.min(input.position, ordered.length)
    ordered.splice(position, 0, moving!)
    for (const [index, column] of ordered.entries()) {
      if (column.id !== columnId && column.position !== index) {
        await tx.boardColumn.update({ where: { id: column.id }, data: { position: index } })
      }
    }
  }
  const column = await (async () => {
    const updated = await tx.boardColumn.update({
      where: { id: columnId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.iconEmoji !== undefined ? { iconEmoji: input.iconEmoji } : {}),
        ...(input.name !== undefined ? { systemNameKey: null } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(position !== undefined ? { position } : {}),
        ...(input.stateBindings !== undefined
          ? { stateBindings: input.stateBindings as unknown as Prisma.InputJsonValue }
          : {}),
      },
    })
    // A column that changed category can no longer hold the placements it has:
    // every one of them was written for work in the old category, and
    // `resolveBoardPlacement` would ignore them anyway. Dropping them here
    // keeps board-written data from going stale.
    if (input.category !== undefined && input.category !== existing.category) {
      await tx.taskBoardPlacement.deleteMany({ where: { columnId } })
    }
    return updated
  })()
  return mapBoardColumn(column)
})

export const deleteBoardColumn = async (
  prisma: PrismaClient,
  boardId: string,
  columnId: string,
  /** Who deleted it, named on the machine access it ends. */
  actorUserId?: string,
): Promise<{ ok: true } | BoardMutationError> => withEditableBoardColumns(prisma, boardId, async tx => {
  const count = await (async () => {
    const result = await tx.boardColumn.deleteMany({ where: { id: columnId, boardId } })
    // A start-work column gone: the machine access that pinned it ends.
    if (result.count > 0) {
      await endStandingPoliciesForScopeInTransaction(tx, { actor: { userId: actorUserId ?? null }, columnId })
    }
    return result.count
  })()
  if (count === 0) return { error: 'COLUMN_NOT_FOUND' as const }
  return { ok: true as const }
})

export const isBoardMutationError = isError

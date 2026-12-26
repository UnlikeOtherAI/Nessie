import type { Prisma, PrismaClient } from '@prisma/client'
import { parseTaskId, type EpicProgress, type EpicSummary, type TaskTypeSummary } from '@nessie/schemas'

import { boardTaskPoolWhere, resolveBoardPlacement, type PlacementColumn } from './board-placement.js'
import { mapTaskTypeSummary, taskTypeSummarySelect } from './project-task-records.js'
import { isUuid } from './task-access.js'

/**
 * The reads that show an epic, or a ticket's link to one
 * (docs/standards/ticket-types-and-epics.md → "Reads"). The only reader that
 * joins an epic's tickets.
 *
 * **An id never confirms a ticket exists.** A `parentTaskId` reaches a reader
 * only when it names an epic-role ticket of the child's own board that the
 * reader may read; anything else — an epic of a restricted run, a stale link
 * from before epics, whatever a bug might write — reads as null, and the child
 * sits at the top of that reader's tree. Readability is the caller's rule, a
 * callback: the viewer rule (`canUserReadRunDerivedRecord`) lives in the API,
 * which this package must not import, the precedent `searchProjectTasks`' own
 * `isReadable` set.
 */

type Db = PrismaClient | Prisma.TransactionClient

/** May the reader open this ticket? Asked of every epic and every ticket counted in one. */
export type TicketReadable = (ticket: { id: string; runId: string | null }) => Promise<boolean>

/** The board an epic is read for: its pool decides which epics exist, its columns where each sits. */
export type EpicBoard = {
  id: string
  isDefault: boolean
  projectId: string
  columns: readonly PlacementColumn[]
}

const summarySelect = {
  id: true,
  title: true,
  purpose: true,
  status: true,
  archivedAt: true,
  runId: true,
  type: { select: taskTypeSummarySelect },
} satisfies Prisma.TaskSelect

/**
 * Epics of one board, as one reader may read them, with their progress.
 *
 * Only the ids that are epic-role tickets of that board's pool come back
 * (`boardTaskPoolWhere`), so a stale or foreign id never does. Progress counts
 * the tickets of the same pool that point at the epic and that the reader may
 * read: `total` leaves out cancelled ones, `done` counts status `done`, an
 * archived done ticket included. Two reads for the epics, one for their
 * tickets and one for the epics' pins — bounded by the ids asked for.
 */
export const listEpicSummaries = async (
  db: Db,
  board: EpicBoard,
  epicIds: readonly string[],
  options: { isReadable: TicketReadable },
): Promise<EpicSummary[]> => {
  const ids = [...new Set(epicIds)].filter(isUuid)
  if (ids.length === 0) return []
  const pool = boardTaskPoolWhere(board)
  const rows = await db.task.findMany({
    where: { id: { in: ids }, projectId: board.projectId, type: { is: { role: 'epic' } }, AND: [pool] },
    select: summarySelect,
  })
  const readable = await Promise.all(rows.map(options.isReadable))
  const epics = rows.filter((_, index) => readable[index])
  if (epics.length === 0) return []
  const epicIdList = epics.map((epic) => epic.id)
  const [children, pins] = await Promise.all([
    db.task.findMany({
      where: { parentTaskId: { in: epicIdList }, projectId: board.projectId, AND: [pool] },
      select: { id: true, parentTaskId: true, status: true, runId: true },
    }),
    db.taskBoardPlacement.findMany({
      where: { boardId: board.id, taskId: { in: epicIdList } },
      select: { taskId: true, columnId: true, position: true },
    }),
  ])
  const childReadable = await Promise.all(children.map(options.isReadable))
  const progress = new Map<string, EpicProgress>(epicIdList.map((id) => [id, { total: 0, done: 0 }]))
  children.forEach((child, index) => {
    const tally = child.parentTaskId ? progress.get(child.parentTaskId) : undefined
    if (!tally || !childReadable[index] || child.status === 'cancelled') return
    tally.total += 1
    if (child.status === 'done') tally.done += 1
  })
  const pinByTask = new Map(pins.map((pin) => [pin.taskId, pin]))
  return epics.flatMap((epic) => {
    const type = mapTaskTypeSummary(epic.type)
    if (!type) return []
    const placement = resolveBoardPlacement(epic, board.columns, pinByTask.get(epic.id))
    return [{
      id: parseTaskId(epic.id),
      title: epic.title ?? epic.purpose ?? null,
      type,
      status: epic.status,
      archivedAt: epic.archivedAt?.toISOString() ?? null,
      columnId: placement?.columnId ?? null,
      progress: progress.get(epic.id) ?? { total: 0, done: 0 },
    }]
  })
}

/**
 * How many tickets an epic holds that the reader may read, archived and
 * cancelled ones included — what a list of its tickets would page through.
 */
export const countEpicTickets = async (
  db: Db,
  epic: { id: string; projectId: string },
  options: { isReadable: TicketReadable },
): Promise<number> => {
  const children = await db.task.findMany({
    where: { parentTaskId: epic.id, projectId: epic.projectId },
    select: { id: true, runId: true },
  })
  return (await Promise.all(children.map(options.isReadable))).filter(Boolean).length
}

/** The board a read resolves an epic on, with the columns `listEpicSummaries` places it by. */
export const loadEpicBoard = (db: Db, boardId: string): Promise<EpicBoard | null> =>
  db.board.findUnique({
    where: { id: boardId },
    select: {
      id: true,
      isDefault: true,
      projectId: true,
      columns: { select: { id: true, category: true, position: true } },
    },
  })

type LinkedTicket = { id: string; projectId: string | null; boardId: string | null; parentTaskId: string | null }

/** The record as it reads when its link names nothing it may show. */
const unlinked = <T extends LinkedTicket>(ticket: T): T =>
  (ticket.parentTaskId ? { ...ticket, parentTaskId: null, ...('parentPosition' in ticket ? { parentPosition: null } : {}) } : ticket)

/**
 * The same records, with every `parentTaskId` that does not name a readable
 * epic-role ticket of the record's own board read as null. For a page of
 * tickets from any number of boards — a search page, a task list, a tool's
 * answer — in three reads however many parents the page names.
 */
export const projectReadableParents = async <T extends LinkedTicket>(
  db: Db,
  tickets: readonly T[],
  options: { isReadable: TicketReadable },
): Promise<T[]> => {
  const parentIds = [...new Set(tickets.flatMap((ticket) => (ticket.parentTaskId ? [ticket.parentTaskId] : [])))]
    .filter(isUuid)
  if (parentIds.length === 0) return tickets.map(unlinked)
  const parents = await db.task.findMany({
    where: { id: { in: parentIds }, type: { is: { role: 'epic' } } },
    select: { id: true, projectId: true, boardId: true, runId: true },
  })
  const readable = await Promise.all(parents.map(options.isReadable))
  const epics = new Map(parents.filter((_, index) => readable[index]).map((parent) => [parent.id, parent]))
  // A null board is its project's default board, on either side of the link.
  const rows = [...tickets, ...epics.values()]
  const projects = [...new Set(rows.flatMap((row) => (row.projectId && !row.boardId ? [row.projectId] : [])))]
  const defaults = projects.length === 0
    ? []
    : await db.board.findMany({
        where: { projectId: { in: projects }, isDefault: true },
        select: { id: true, projectId: true },
      })
  const defaultByProject = new Map(defaults.map((board) => [board.projectId, board.id]))
  const home = (row: { projectId: string | null; boardId: string | null }): string | null =>
    row.projectId ? row.boardId ?? defaultByProject.get(row.projectId) ?? null : null
  return tickets.map((ticket) => {
    if (!ticket.parentTaskId) return ticket
    const epic = epics.get(ticket.parentTaskId)
    const ticketHome = home(ticket)
    const linked = epic !== undefined && ticketHome !== null
      && epic.projectId === ticket.projectId && home(epic) === ticketHome
    return linked ? ticket : unlinked(ticket)
  })
}

type BoardCard = {
  id: string
  parentTaskId: string | null
  type: TaskTypeSummary | null
  title?: string | null
  purpose?: string | null
  status?: EpicSummary['status']
  archivedAt?: string | null
  columnId?: string | null
}

/**
 * A board read's epics: every epic among its cards and every epic one of its
 * cards is in, as the reader may read them — the epics a sprint or the read
 * cap left out included — and the cards with any other link read as null.
 */
export const withBoardEpics = async <T extends BoardCard>(
  db: Db,
  board: EpicBoard,
  tasks: readonly T[],
  options: { isReadable: TicketReadable; preloadedFromBoard?: boolean },
): Promise<{ tasks: T[]; epics: EpicSummary[] }> => {
  const candidates = [...new Set(tasks.flatMap((task) => [
    ...(task.type?.role === 'epic' ? [task.id] : []),
    ...(task.parentTaskId ? [task.parentTaskId] : []),
  ]))].filter(isUuid)
  let epics: EpicSummary[]
  if (candidates.length === 0) {
    epics = []
  } else if (options.preloadedFromBoard) {
    const preloadedById = new Map<string, T>()
    for (const task of tasks) {
      if (task.type?.role === 'epic' && task.status !== undefined) preloadedById.set(task.id, task)
    }
    const missingIds = candidates.filter((id) => !preloadedById.has(id))
    const preloadedIds = candidates.filter((id) => preloadedById.has(id))
    const pool = boardTaskPoolWhere(board)
    const [missingEpics, preloadedChildren] = await Promise.all([
      missingIds.length > 0 ? listEpicSummaries(db, board, missingIds, options) : Promise.resolve([]),
      preloadedIds.length > 0
        ? db.task.findMany({
            where: { parentTaskId: { in: preloadedIds }, projectId: board.projectId, AND: [pool] },
            select: { id: true, parentTaskId: true, status: true, runId: true },
          })
        : Promise.resolve([]),
    ])
    const childReadable = await Promise.all(preloadedChildren.map(options.isReadable))
    const progress = new Map<string, EpicProgress>(preloadedIds.map((id) => [id, { total: 0, done: 0 }]))
    preloadedChildren.forEach((child, index) => {
      const tally = child.parentTaskId ? progress.get(child.parentTaskId) : undefined
      if (!tally || !childReadable[index] || child.status === 'cancelled') return
      tally.total += 1
      if (child.status === 'done') tally.done += 1
    })
    const preloadedSummaries: EpicSummary[] = preloadedIds.flatMap((id) => {
      const epic = preloadedById.get(id)
      if (!epic?.type || epic.status === undefined) return []
      return [{
        id: parseTaskId(epic.id),
        title: epic.title ?? epic.purpose ?? null,
        type: epic.type,
        status: epic.status,
        archivedAt: epic.archivedAt ?? null,
        columnId: epic.columnId ?? null,
        progress: progress.get(epic.id) ?? { total: 0, done: 0 },
      }]
    })
    epics = [...preloadedSummaries, ...missingEpics]
  } else {
    epics = await listEpicSummaries(db, board, candidates, options)
  }
  const known = new Set<string>(epics.map((epic) => epic.id))
  return {
    tasks: tasks.map((task) => (task.parentTaskId && !known.has(task.parentTaskId)
      ? { ...task, parentTaskId: null, ...('parentPosition' in task ? { parentPosition: null } : {}) }
      : task)),
    epics,
  }
}

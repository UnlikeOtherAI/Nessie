import { compareEpicChildren, isArchivedStatus, type BoardEpicDisplayRecord } from '@nessie/schemas'

/**
 * The board's List view as data (docs/standards/ticket-types-and-epics.md →
 * "The List view"): the whole board as one list, each epic's tickets gathered
 * under it, one level deep. Pure, so its ordering and its context rows are
 * unit tests rather than screenshots.
 *
 * - **Order is the board's own.** A row sorts by its column's position (no
 *   column — archived — last), then by its place in the board read, which is
 *   already the order the columns draw. The top level holds every epic and
 *   every ticket in no epic; an epic's tickets follow it in the same order,
 *   whatever columns they are in.
 * - **Context rows.** A ticket whose epic is not among the rows — a scrum
 *   board's sprint left it out, the read cap, a filter, an archived epic —
 *   still sits under its epic, drawn from the read's `epics` as a context row.
 * - **Archived rows** appear only with Show archived, last within their level.
 */

/** What the tree needs of a card. */
export type BoardListTicket = {
  id: string
  columnId: string | null
  parentTaskId: string | null
  parentPosition?: number | null
  archivedAt: string | null
  status?: string | null
  type: { role: string } | null
}

export type BoardListRow<T extends BoardListTicket> =
  | { kind: 'ticket'; task: T }
  /** An epic drawn only for the tickets under it: muted, still openable. */
  | { kind: 'context'; epic: BoardEpicDisplayRecord }

export type BoardListNode<T extends BoardListTicket> = {
  id: string
  row: BoardListRow<T>
  /** An epic's summary — its progress — from the board read; null for a ticket that is not an epic. */
  epic: BoardEpicDisplayRecord | null
  archived: boolean
  /** Its tickets, in board order. Only an epic has any. */
  children: BoardListNode<T>[]
  /** Whether its tickets are drawn. Every epic starts expanded. */
  expanded: boolean
}

export type BoardListTree<T extends BoardListTicket> = {
  nodes: BoardListNode<T>[]
  /** Some epic holds tickets in this tree, so *Collapse all* has something to do. */
  hasEpicWithTickets: boolean
}

export type BoardListInput<T extends BoardListTicket> = {
  /** The cards to draw, already narrowed by the board's filters, in board-read order. */
  tasks: readonly T[]
  /** The board read's epics: every epic among its cards or holding one of them. */
  epics: readonly BoardEpicDisplayRecord[]
  /** The board's columns; their positions order the rows. */
  columns: readonly { id: string; position: number }[]
  showArchived: boolean
  /** The epics whose tickets are folded away. */
  collapsed: ReadonlySet<string>
}

type Sortable = { columnId: string | null; archived: boolean; index: number }

const isEpicTicket = (task: BoardListTicket): boolean => task.type?.role === 'epic'

const isArchivedEntry = (entry: { archivedAt: string | null; status?: string | null }): boolean =>
  Boolean(entry.archivedAt) || (entry.status != null && isArchivedStatus(entry.status))

export const buildBoardListTree = <T extends BoardListTicket>(input: BoardListInput<T>): BoardListTree<T> => {
  const position = new Map(input.columns.map((column) => [column.id, column.position]))
  const drawn = input.tasks.filter((task) => input.showArchived || !isArchivedEntry(task))
  const summaries = new Map<string, BoardEpicDisplayRecord>(input.epics.map((epic) => [epic.id, epic]))
  const order = new Map<string, Sortable>()
  const compare = (a: string, b: string): number => {
    const left = order.get(a)
    const right = order.get(b)
    if (!left || !right) return 0
    if (left.archived !== right.archived) return left.archived ? 1 : -1
    const leftColumn = left.columnId === null ? Infinity : position.get(left.columnId) ?? Infinity
    const rightColumn = right.columnId === null ? Infinity : position.get(right.columnId) ?? Infinity
    if (leftColumn !== rightColumn) return leftColumn - rightColumn
    return left.index - right.index
  }

  drawn.forEach((task, index) => {
    order.set(task.id, { columnId: task.columnId, archived: isArchivedEntry(task), index })
  })
  const epicRows = new Set(drawn.filter(isEpicTicket).map((task) => task.id))
  const children = new Map<string, T[]>()
  const topLevel: T[] = []
  for (const task of drawn) {
    // A card names its epic only when the read resolved it: in `epics`, or a drawn epic.
    const parent = task.parentTaskId
    if (parent && !isEpicTicket(task) && (epicRows.has(parent) || summaries.has(parent))) {
      children.set(parent, [...(children.get(parent) ?? []), task])
    } else {
      topLevel.push(task)
    }
  }
  // An epic that is not a drawn row but holds drawn tickets is drawn for them.
  const contextEpics = [...children.keys()].flatMap((id) => {
    const summary = epicRows.has(id) ? undefined : summaries.get(id)
    return summary ? [summary] : []
  })
  contextEpics.forEach((epic, offset) => {
    order.set(epic.id, { columnId: epic.columnId, archived: isArchivedEntry(epic), index: drawn.length + offset })
  })

  const node = (row: BoardListRow<T>, id: string, archived: boolean): BoardListNode<T> => {
    const kids = (children.get(id) ?? []).sort(compareEpicChildren)
    const isEpic = row.kind === 'context' || isEpicTicket(row.task)
    return {
      id,
      row,
      epic: isEpic ? summaries.get(id) ?? null : null,
      archived,
      children: kids.map((task) => node({ kind: 'ticket', task }, task.id, isArchivedEntry(task))),
      expanded: !input.collapsed.has(id),
    }
  }
  const nodes = [
    ...topLevel.map((task) => node({ kind: 'ticket', task }, task.id, isArchivedEntry(task))),
    ...contextEpics.map((epic) => node({ kind: 'context', epic }, epic.id, isArchivedEntry(epic))),
  ].sort((a, b) => compare(a.id, b.id))
  return { nodes, hasEpicWithTickets: nodes.some((entry) => entry.children.length > 0) }
}

/** Every epic id in the tree that holds tickets — what *Collapse all* folds. */
export const epicIdsWithTickets = <T extends BoardListTicket>(tree: BoardListTree<T>): string[] =>
  tree.nodes.filter((entry) => entry.children.length > 0).map((entry) => entry.id)

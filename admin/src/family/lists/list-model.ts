import { findTeamLists, type BoardColumnRecord, type BoardRecord, type BoardTaskRecord } from '@nessie/schemas'

/**
 * A family's lists as the Lists section draws them. A list is a board of the
 * family's own project and an item is a ticket on it; ticking an item moves it
 * to the board's done column. Pure, so the order, an item's states and the
 * optimistic tick are tested without a browser.
 */

export type ListKind = 'shopping' | 'toDo' | 'other'
export type FamilyList = { board: BoardRecord; kind: ListKind }

/**
 * Shopping and To do first, found by the starting set's own rules
 * (`findTeamLists`, never by name: the family renames them), then the
 * family's other lists in board order.
 */
export const orderFamilyLists = (boards: readonly BoardRecord[]): FamilyList[] => {
  const live = boards.filter((board) => !board.archivedAt)
  // A board from an older replica has no age, so it cannot be one of the two.
  const dated = live.flatMap((board) => board.createdAt ? [{ ...board, createdAt: board.createdAt }] : [])
  const found = findTeamLists(dated)
  const byId = (id: string | undefined) => live.find((board) => board.id === id)
  const shopping = byId(found.shopping?.id)
  const toDo = byId(found.toDo?.id)
  const rest = live
    .filter((board) => board !== shopping && board !== toDo)
    .sort((left, right) => left.position - right.position)
  return [
    ...(shopping ? [{ board: shopping, kind: 'shopping' as const }] : []),
    ...(toDo ? [{ board: toDo, kind: 'toDo' as const }] : []),
    ...rest.map((board) => ({ board, kind: 'other' as const })),
  ]
}

/** Two of these are a list's whole shape: where an item waits, and where a ticked one goes. */
export type ListColumns = { open: BoardColumnRecord; ticked: BoardColumnRecord }

/** The board's first open column and its first done column; null when it has no done column. */
export const listColumns = (board: Pick<BoardRecord, 'columns'>): ListColumns | null => {
  const columns = [...board.columns].sort((left, right) => left.position - right.position)
  const ticked = columns.find((column) => column.category === 'done')
  const open = columns.find((column) => column.category !== 'done')
  return open && ticked ? { open, ticked } : null
}

export type ItemState = 'open' | 'ticked'
export type ListItem = { task: BoardTaskRecord; state: ItemState }

/** Ticked when it sits in any done column of the list, or has no column and is done. */
export const itemState = (task: BoardTaskRecord, board: Pick<BoardRecord, 'columns'>): ItemState => {
  const column = board.columns.find((candidate) => candidate.id === task.columnId)
  if (column) return column.category === 'done' ? 'ticked' : 'open'
  return task.status === 'done' ? 'ticked' : 'open'
}

/**
 * The person's taps the server has not confirmed yet: item id → the state the
 * tap asked for. Drawn over the server's answer so a tick shows at once.
 */
export type PendingTicks = ReadonlyMap<string, ItemState>

export const withPending = (pending: PendingTicks, id: string, state: ItemState): PendingTicks =>
  new Map(pending).set(id, state)

/**
 * A refused tap is forgotten, but only if it is still the newest tap on that
 * item: a second tap made while the first was in flight stands.
 */
export const withoutPending = (pending: PendingTicks, id: string, state: ItemState): PendingTicks => {
  if (pending.get(id) !== state) return pending
  const next = new Map(pending)
  next.delete(id)
  return next
}

/**
 * Taps the server now agrees with, or whose item is gone, are settled. What
 * is left still differs from the server and is still drawn.
 */
export const settlePending = (pending: PendingTicks, items: readonly ListItem[]): PendingTicks => {
  const server = new Map<string, ItemState>(items.map((item) => [item.task.id, item.state]))
  const next = new Map([...pending].filter(([id, state]) => server.has(id) && server.get(id) !== state))
  return next.size === pending.size ? pending : next
}

/** The board's live items with the server's state; archived and cancelled ones are not on the list. */
export const serverItems = (tasks: readonly BoardTaskRecord[], board: Pick<BoardRecord, 'columns'>): ListItem[] =>
  tasks
    .filter((task) => !task.archivedAt && task.status !== 'cancelled')
    .map((task) => ({ task, state: itemState(task, board) }))

const time = (value: string): number => Date.parse(value)

/**
 * Open items in the list's own order (oldest first where the board has none),
 * then ticked ones, most recently ticked first, each with any pending tap drawn.
 */
const placed = (item: ListItem): number => item.task.position ?? Number.MAX_SAFE_INTEGER

export const splitItems = (
  items: readonly ListItem[],
  pending: PendingTicks,
): { open: ListItem[]; ticked: ListItem[] } => {
  const drawn = items.map((item) => {
    const state = pending.get(item.task.id)
    return state && state !== item.state ? { ...item, state } : item
  })
  const open = drawn
    .filter((item) => item.state === 'open')
    .sort((left, right) => placed(left) - placed(right) || time(left.task.createdAt) - time(right.task.createdAt))
  const ticked = drawn
    .filter((item) => item.state === 'ticked')
    .sort((left, right) => time(right.task.updatedAt) - time(left.task.updatedAt))
  return { open, ticked }
}

/** How many items are still to do or get. */
export const itemsLeft = (tasks: readonly BoardTaskRecord[], board: Pick<BoardRecord, 'columns'>): number =>
  serverItems(tasks, board).filter((item) => item.state === 'open').length

/**
 * An item's day as a person reads it. Local midnight is a day's item with no
 * time, the rule the Calendar draws it by.
 */
export type ItemDay = {
  relative: 'today' | 'tomorrow' | 'yesterday' | null
  date: Date
  time: Date | null
  overdue: boolean
}

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

export const itemDay = (dueDate: string | null, now: Date): ItemDay | null => {
  if (!dueDate) return null
  const due = new Date(dueDate)
  if (Number.isNaN(due.getTime())) return null
  const days = Math.round((startOfDay(due) - startOfDay(now)) / 86_400_000)
  const timed = due.getHours() !== 0 || due.getMinutes() !== 0
  return {
    relative: days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : null,
    date: due,
    time: timed ? due : null,
    overdue: timed ? due.getTime() < now.getTime() : days < 0,
  }
}

/** The local day (`YYYY-MM-DD`) and time (`HH:MM`, empty at midnight) a date field and time field show. */
export const dayFields = (dueDate: string | null): { day: string; time: string } => {
  if (!dueDate) return { day: '', time: '' }
  const due = new Date(dueDate)
  if (Number.isNaN(due.getTime())) return { day: '', time: '' }
  const pad = (value: number) => String(value).padStart(2, '0')
  const day = `${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}`
  const midnight = due.getHours() === 0 && due.getMinutes() === 0
  return { day, time: midnight ? '' : `${pad(due.getHours())}:${pad(due.getMinutes())}` }
}

/**
 * The Nessie recruit whose job is the family's meals and shopping, and so
 * the one a photo of the fridge is sent to (`NessieRecruitKey`).
 */
export const LISTS_HELPER_KEY = 'basil'

export type PhotoHelper = { kind: 'helper'; agentId: string } | { kind: 'assistant' }

/**
 * Who reads a photo for the Shopping list: the family's hired meals-and-shopping
 * helper when there is one, otherwise the person's own assistant, which holds
 * the list tools already.
 */
export const photoHelper = (recruits: readonly { key: string; hiredAgentId: string | null }[]): PhotoHelper => {
  const hired = recruits.find((recruit) => recruit.key === LISTS_HELPER_KEY && recruit.hiredAgentId)?.hiredAgentId
  return hired ? { kind: 'helper', agentId: hired } : { kind: 'assistant' }
}

/** Only a parent renames or removes a list, and Shopping and To do are never removed here. */
export const canRemoveList = (list: FamilyList, parent: boolean): boolean => parent && list.kind === 'other'

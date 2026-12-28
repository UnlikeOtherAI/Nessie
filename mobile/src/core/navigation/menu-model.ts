import type {
  MenuAction, MenuColumn, MenuCommand, MenuEntry,
} from '../../../../admin/src/lib/interface/catalogue.generated'
import type { NativeLocale } from '../../i18n/native'
import type { MeResponse } from '../contract'
import { pathnameOf, queryOf } from './address'
import type { NavigationCopy } from './copy'
import type { MenuIcon } from './menu-icons'

/**
 * A section's list, as the model `MenuColumnView.swift` and `ShellColumn.kt`
 * already draw. The core writes the rows; the native lists stay as they are.
 */
export type { MenuAction, MenuColumn, MenuCommand, MenuEntry }

export type MenuInput = {
  me: MeResponse
  copy: NavigationCopy
  locale: NativeLocale
  /** The list has a column of its own, so the row of the screen beside it is marked. */
  besideList: boolean
  /** The address on screen, or null on a phone, where the list is the screen. */
  current: string | null
  expanded(id: string, startsOpen: boolean): boolean
  /** The person's own order of mailbox rows on this device, by their row ids. */
  mailboxOrder?: readonly string[]
  /** Temporary choices belong to this list in this signed-in session. */
  filters?: ReadonlyMap<string, string>
}

/** Reads one API path and answers its `data`. `total` answers `meta.total`, for a list asked with `countOnly`. */
export type MenuRead = ((path: string) => Promise<unknown>) & { total(path: string): Promise<number> }

export type MenuReadProgress<Data> = {
  /** Only a newly disclosed branch needs a read. */
  expanding: boolean
  /** Show links before their optional counts arrive. */
  publish(data: Data): void
}

/**
 * One section's list. `read` may answer in part: what failed keeps the value
 * of `previous`. It throws only when nothing at all could be read.
 */
export type MenuSource<Data = unknown> = {
  id: string
  /** The section's own address, which is also the key of its slot. */
  root: string
  read(get: MenuRead, input: MenuInput, previous: Data | undefined, progress?: MenuReadProgress<Data>): Promise<Data>
  /** A newly opened branch needs data that was not requested while folded. */
  readOnExpand?(id: string, input: MenuInput): boolean
  /** `data` is absent until the first read lands: rows that need no reading are drawn at once. */
  draw(data: Data | undefined, input: MenuInput): MenuColumn
  /** What a row's long-press item changes. Absent where the list only reads. */
  act?(command: string, data: Data | undefined, input: MenuInput): MenuWrite | null
}

/** Why a change was not made, and the screen that explains it. */
export type MenuRefusal = { title: string; body: string; address?: string }

export type MenuWrite = {
  path: string
  body: unknown
  /** Null when the change was made. `answer` is absent when the server refused the request itself. */
  refusal(answer: unknown, status?: number): MenuRefusal | null
}

/** Keeps a source's own data type while the registry holds sources of every kind. */
export const defineMenu = <Data>(source: MenuSource<Data>): MenuSource => source as MenuSource

/** What a row asks for. The core reads it back in `menuRequest`. */
export const openCommand = (address: string): string => `open:${address}`
export const foldCommand = (id: string): string => `fold:${id}`
export const RETRY_COMMAND = 'retry'
/** A long-press item's change, read back by the list's own source. */
export const actCommand = (command: string): string => `act:${command}`
/** A row's move, sent as the value beside the row's own id. */
export const MOVE_UP = 'move:up'
export const MOVE_DOWN = 'move:down'

export type MenuRequest =
  | { kind: 'open'; address: string } | { kind: 'fold'; id: string } | { kind: 'retry' }
  | { kind: 'act'; command: string }

export const menuRequest = (command: string): MenuRequest | null => {
  if (command.startsWith('open:/')) return { kind: 'open', address: command.slice(5) }
  if (command.startsWith('fold:') && command.length > 5) return { kind: 'fold', id: command.slice(5) }
  if (command.startsWith('act:') && command.length > 4) return { kind: 'act', command: command.slice(4) }
  return command === RETRY_COMMAND ? { kind: 'retry' } : null
}

export type RowOptions = {
  icon?: MenuIcon
  /** A service's own mark, by its name in the design system. It is drawn instead of the icon. */
  mark?: string
  /** A lifecycle stage: its face when it wears one, its tone and the colour its team chose. */
  stage?: { face?: string; tone: string; color?: string }
  hint?: string
  depth?: number
  count?: { value: number; label: string }
  badge?: { value: number; label: string }
  accessories?: MenuEntry['accessories']
  commands?: MenuCommand[]
}

export const menuRow = (id: string, title: string, address: string, options: RowOptions = {}): MenuEntry => ({
  id, kind: 'row', depth: options.depth ?? 0, title,
  ...(options.icon ? { icon: options.icon } : {}),
  ...(options.mark ? { mark: options.mark } : {}),
  ...(options.stage ? { tone: options.stage.tone } : {}),
  ...(options.stage?.face ? { face: options.stage.face } : {}),
  ...(options.stage?.color ? { color: options.stage.color } : {}),
  ...(options.hint ? { hint: options.hint } : {}),
  ...(options.count && options.count.value > 0
    ? { count: String(options.count.value), countLabel: options.count.label } : {}),
  ...(options.badge && options.badge.value > 0
    ? { badge: String(options.badge.value), badgeLabel: options.badge.label } : {}),
  ...(options.accessories?.length ? { accessories: options.accessories } : {}),
  commands: [{ id: openCommand(address), label: title, role: 'select', disabled: false }, ...options.commands ?? []],
})

export const menuHeading = (id: string, title: string, depth = 0): MenuEntry =>
  ({ id, kind: 'heading', depth, title, commands: [] })

type Fold = {
  id: string
  title: string
  rows: MenuEntry[]
  startsOpen?: boolean
  /** What stands beside the title: a "+" or a menu of things to add. */
  commands?: MenuCommand[]
  kind?: 'header' | 'fold'
  depth?: number
  count?: { value: number; label: string }
  badge?: { value: number; label: string }
}

/** A titled group that opens and closes. The person's choice outlives the screen. */
export const menuFold = (fold: Fold, input: MenuInput): MenuEntry[] => {
  const expanded = input.expanded(fold.id, fold.startsOpen !== false)
  const { expand, collapse } = input.copy.clients
  const label = (expanded ? collapse : expand).replace('{{name}}', fold.title)
  return [{
    id: fold.id, kind: fold.kind ?? 'header', depth: fold.depth ?? 0, title: fold.title, expanded,
    ...(fold.count && fold.count.value > 0 ? { count: String(fold.count.value), countLabel: fold.count.label } : {}),
    ...(fold.badge && fold.badge.value > 0 ? { badge: String(fold.badge.value), badgeLabel: fold.badge.label } : {}),
    commands: [{ id: foldCommand(fold.id), label, role: 'disclosure', disabled: false }, ...fold.commands ?? []],
  }, ...(expanded ? fold.rows : [])]
}

const pairs = (address: string): [string, string][] => [...new URLSearchParams(queryOf(address))]

/** How closely a row names the screen: 0 when it does not, more when its path or query says more. */
const closeness = (address: string, current: string): number => {
  const [row, open] = [pathnameOf(address), pathnameOf(current)]
  if (open !== row && !open.startsWith(`${row}/`)) return 0
  const query = new URLSearchParams(queryOf(current))
  const wanted = pairs(address)
  if (open === row && !wanted.every(([key, value]) => query.get(key) === value)) return 0
  return row.length * 100 + (open === row ? 10 + wanted.length : 0)
}

/** Marks the one row whose screen stands beside the list. */
export const markCurrent = (entries: MenuEntry[], current: string | null): MenuEntry[] => {
  if (current === null) return entries
  let best = 0
  let selected: MenuEntry | undefined
  for (const entry of entries) {
    const request = entry.kind === 'row' ? menuRequest(entry.commands[0]?.id ?? '') : null
    const score = request?.kind === 'open' ? closeness(request.address, current) : 0
    if (score > best) [best, selected] = [score, entry]
  }
  return entries.map(entry => entry === selected ? { ...entry, selected: true } : entry)
}

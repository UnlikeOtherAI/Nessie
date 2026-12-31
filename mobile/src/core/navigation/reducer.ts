import type { OpenIntent } from '../contract'
import { type CoreLayout, besideIn, layoutFor, pathnameOf } from './address'
import { listColumnOf } from './list-columns'
import { resolveAddress, type NavEntry, type Resolved } from './presenter'
import { keepsChannelOrigin, replacesEntry } from './replace'
import {
  CHANNELS_ROOT, matchSurface, normalizeNavigationPathname, surfaceRootPath, surfaceScreen, surfaceSeedChain,
} from './surfaces'

/** What navigation needs of a tab. Titles, icons and pictures are the chrome's (`tabs.ts`). */
export type TabRoot = { key: string; path: string }

export type NavState = {
  /** The session generation this history belongs to. */
  generation: string
  layout: CoreLayout
  tabs: readonly TabRoot[]
  selected: string
  /**
   * One history per tab, oldest first. The first entry is the tab's root, or
   * beside a list the screen of that section standing in the detail.
   */
  stacks: Readonly<Record<string, readonly NavEntry[]>>
  /** One sheet over whatever is open. A second one takes its place. */
  sheet: NavEntry | null
  /** Never reset, so a key names one visit for the life of the process. */
  nextKey: number
}

export type NavSnapshot = { version: 1; selected: string; stacks: Record<string, string[]> }

export type NavAction =
  | { type: 'reset'; generation: string; tabs: readonly TabRoot[]; snapshot?: NavSnapshot | null }
  | { type: 'tabs'; tabs: readonly TabRoot[] }
  | { type: 'layout'; layout: CoreLayout }
  | { type: 'open'; address: string; intent: OpenIntent }
  /** A push, a universal link or a restored address: its parents are put beneath it. */
  | { type: 'link'; address: string }
  | { type: 'back' }
  /** The system already popped: `key` is the screen on top now. */
  | { type: 'popped'; key: string }
  | { type: 'close-sheet'; key: string }
  /** The screen of this visit found that it cannot draw the address. */
  | { type: 'missing'; key: string }
  | { type: 'select'; tab: string }
  /** Back or forward through the places a person has been, which may be in another tab. */
  | { type: 'revisit'; address: string }

/** Longest history kept in one tab. The oldest visit above the root goes first. */
export const MAX_ENTRIES = 40

export const emptyNavigation = (layout: CoreLayout): NavState =>
  ({ generation: '', layout, tabs: [], selected: '', stacks: {}, sheet: null, nextKey: 1 })

export const stackOf = (state: NavState, tab = state.selected): readonly NavEntry[] => state.stacks[tab] ?? []
export const topOf = (state: NavState): NavEntry | null => stackOf(state).at(-1) ?? null

/** A screen that belongs to wherever it was opened: a crew opened from a shift goes back to the shift. */
const belongsToOrigin = (address: string): boolean => {
  const surface = matchSurface(normalizeNavigationPathname(address))?.surface
  return surface?.parent === 'origin' && surface.type === 'detail' && surface.depth > 1
}

/** The screen that has a place in the section's list: what an open detail was opened from, or else the open one. */
export const placeOf = (state: NavState): NavEntry | null =>
  stackOf(state).findLast(entry => !belongsToOrigin(entry.address)) ?? topOf(state)

/** Hands out keys while one action is reduced. */
class Keys {
  constructor(private next: number) {}
  entry(resolved: Resolved, tab: string): NavEntry {
    return { key: `visit-${this.next++}`, tab, ...resolved }
  }
  get value(): number { return this.next }
}

const layoutName = (layout: CoreLayout) => layout.besideList ? 'split' as const : 'single' as const

const rootOf = (tab: TabRoot, layout: CoreLayout): Resolved =>
  resolveAddress(tab.path, layoutFor(layout, tab.key)) ?? { address: tab.path, presenter: 'page', missing: true }

const under = (address: string, root: string): boolean => {
  const path = pathnameOf(address)
  return path === root || path.startsWith(`${root}/`)
}

/** Alerts are read from the bell in Channels in both apps, whichever section the web registry files them under. */
const sectionRoot = (address: string): string =>
  pathnameOf(address) === '/alerts' ? CHANNELS_ROOT : surfaceRootPath(address)

/** The tab an address belongs to: a project's own shortcut before Projects, and null when no tab holds it. */
export const tabOwning = (tabs: readonly TabRoot[], address: string): string | null => {
  const shortcut = tabs.find(tab => tab.key.startsWith('project:') && under(address, tab.path))
  if (shortcut) return shortcut.key
  const root = sectionRoot(address)
  return tabs.find(tab => tab.path === root)?.key ?? null
}

/** Your settings has no tab of its own, so its list is an ordinary screen on the way to a settings page. */
const isOtherSection = (path: string, tab: TabRoot): boolean =>
  path !== '/settings' && path !== tab.path && surfaceRootPath(path) === path

/** From a tab's root to `target`, with the parents a person would have passed through. */
const chainTo = (tab: TabRoot, target: Resolved, layout: CoreLayout): Resolved[] => {
  const root = rootOf(tab, layout)
  const shortcut = tab.key.startsWith('project:')
  const parents = surfaceSeedChain(
    normalizeNavigationPathname(target.address), listColumnOf(tab.key) ? layoutName(layout) : 'single')
    .reverse().filter(path => !isOtherSection(path, tab) && (!shortcut || under(path, tab.path)))
    .flatMap(path => {
      const parent = resolveAddress(path, layout)
      return parent && !parent.missing && parent.presenter !== 'sheet' ? [parent] : []
    })
  const chain = [root]
  for (const step of [...parents, target]) {
    // An address of the root's own screen is the root in another state, not a visit above it.
    if (pathnameOf(step.address) === pathnameOf(chain.at(-1)?.address ?? '')) chain.pop()
    chain.push(step)
  }
  // Beside its list a section's first screen is the floor: nothing is beneath it to go back to.
  return besideList(layout, tab.key) && sharesFloor(chain[0], chain[1]) ? chain.slice(1) : chain
}

/** Visits already open on the way keep their key, so their screens are not built again. */
const visited = (stack: readonly NavEntry[], chain: readonly Resolved[], tab: string, keys: Keys): NavEntry[] => {
  let same = true
  return chain.map((step, index) => {
    const open = stack[index]
    same = same && open?.address === step.address
    return same && open ? open : keys.entry(step, tab)
  })
}

/**
 * Whether a tab's screens stand beside its list, so that one takes the place of another. Docs, Search and most of
 * Nessie Family have no list on a wide screen either: their screens go on top of each other, as on a phone.
 */
const besideList = (layout: CoreLayout, tab: string): boolean => besideIn(layout, tab) && listColumnOf(tab) !== null

const sectionDepth = (address: string, layout: CoreLayout) =>
  surfaceScreen(normalizeNavigationPathname(address), layoutName(layout))

function sharesFloor(root: Resolved | undefined, next: Resolved | undefined): boolean {
  if (!root || !next) return false
  const layout: CoreLayout = { platform: 'ios', besideList: true }
  const [a, b] = [sectionDepth(root.address, layout), sectionDepth(next.address, layout)]
  return a !== null && b !== null && a.section === b.section && a.depth === b.depth
}

const trimmed = (stack: readonly NavEntry[]): readonly NavEntry[] =>
  stack.length <= MAX_ENTRIES ? stack : [...stack.slice(0, 1), ...stack.slice(stack.length - MAX_ENTRIES + 1)]

const withStack = (state: NavState, tab: string, stack: readonly NavEntry[], keys?: Keys): NavState => ({
  ...state, stacks: { ...state.stacks, [tab]: trimmed(stack) }, ...(keys ? { nextKey: keys.value } : {}),
})

const homeKey = (tabs: readonly TabRoot[]): string => tabs[0] === undefined ? ''
  : (tabs.find(tab => tab.key === 'channels' || tab.key === 'family-home') ?? tabs[0]).key

const setTabs = (state: NavState, tabs: readonly TabRoot[]): NavState => {
  const keys = new Keys(state.nextKey)
  const stacks: Record<string, readonly NavEntry[]> = {}
  for (const tab of tabs) {
    const kept = state.stacks[tab.key]
    stacks[tab.key] = kept?.length ? kept : [keys.entry(rootOf(tab, state.layout), tab.key)]
  }
  const selected = tabs.some(tab => tab.key === state.selected) ? state.selected : homeKey(tabs)
  return { ...state, tabs, stacks, selected, nextKey: keys.value }
}

const reset = (state: NavState, action: Extract<NavAction, { type: 'reset' }>): NavState => {
  const fresh = setTabs({ ...state, generation: action.generation, tabs: [], stacks: {}, sheet: null, selected: '' },
    action.tabs)
  const { snapshot } = action
  if (!snapshot) return fresh
  const keys = new Keys(fresh.nextKey)
  const stacks = { ...fresh.stacks }
  for (const tab of action.tabs) {
    const saved = (snapshot.stacks[tab.key] ?? []).flatMap(address => {
      const step = resolveAddress(address, state.layout)
      return step && !step.missing && step.presenter !== 'sheet' ? [step] : []
    })
    if (!saved.length) continue
    // A history saved in another layout, or by another build, still starts at this tab's root.
    const root = rootOf(tab, state.layout)
    const rooted = pathnameOf(saved[0]?.address ?? '') === pathnameOf(root.address)
      || (besideList(state.layout, tab.key) && sharesFloor(root, saved[0]))
    stacks[tab.key] = trimmed((rooted ? saved : [root, ...saved]).map(step => keys.entry(step, tab.key)))
  }
  const selected = action.tabs.some(tab => tab.key === snapshot.selected) ? snapshot.selected : fresh.selected
  return { ...fresh, stacks, selected, nextKey: keys.value }
}

/** Selects the tab whose root this is, standing on it. Null when no tab has this root. */
const openRoot = (state: NavState, target: Resolved, tabs = state.tabs): NavState | null => {
  const tab = tabs.find(item => pathnameOf(rootOf(item, state.layout).address) === pathnameOf(target.address))
  if (!tab) return null
  const [root] = stackOf(state, tab.key)
  if (root?.address === target.address) return { ...withStack(state, tab.key, [root]), selected: tab.key }
  const keys = new Keys(state.nextKey)
  return { ...withStack(state, tab.key, [keys.entry(target, tab.key)], keys), selected: tab.key }
}

const replaceTop = (state: NavState, target: Resolved): NavState => {
  const stack = stackOf(state)
  const top = stack.at(-1)
  if (!top || top.address === target.address) return state
  // The screen changed its own query. It keeps its place, its key and what it has drawn.
  if (pathnameOf(top.address) === pathnameOf(target.address) && top.presenter === target.presenter) {
    return withStack(state, state.selected, [...stack.slice(0, -1), { ...top, ...target }])
  }
  const keys = new Keys(state.nextKey)
  return withStack(state, state.selected, [...stack.slice(0, -1), keys.entry(target, state.selected)], keys)
}

/** The open screen gives its place to `target`, which is never drawn a second time where it already stands. */
const stepAside = (state: NavState, target: Resolved): NavState => {
  const stack = stackOf(state)
  const self = pathnameOf(stack.at(-1)?.address ?? '') === pathnameOf(target.address)
  if (self) return replaceTop(state, target)
  const beneath = stack.length > 1 ? withStack(state, state.selected, stack.slice(0, -1)) : state
  if (stack.at(-2)?.address === target.address) return beneath
  return openRoot(beneath, target, state.tabs.filter(tab => !tab.key.startsWith('project:')))
    ?? replaceTop(state, target)
}

const push = (state: NavState, target: Resolved): NavState => {
  const stack = stackOf(state)
  const top = stack.at(-1)
  if (!top || top.address === target.address) return state
  const keepOrigin = keepsChannelOrigin(top.address, target.address)
  // Opening an item from a list must retain the list even when the item was open before it.
  if (!keepOrigin && stack.at(-2)?.address === target.address) {
    return withStack(state, state.selected, stack.slice(0, -1))
  }
  if (replacesEntry(top.address, target.address, state.layout)) return replaceTop(state, target)
  let beneath = stack
  // Your settings bring their list along, whichever tab they are open in.
  const settings = besideIn(state.layout, state.selected) && under(target.address, '/settings')
  if (!keepOrigin && (settings || besideList(state.layout, state.selected))) {
    // Beside the list, a screen of the same section takes the place of the one at its own depth.
    const next = belongsToOrigin(target.address) ? null : sectionDepth(target.address, state.layout)
    while (next && beneath.length) {
      const last = sectionDepth(beneath.at(-1)?.address ?? '', state.layout)
      if (!last || last.section !== next.section || last.depth < next.depth) break
      beneath = beneath.slice(0, -1)
    }
  }
  const keys = new Keys(state.nextKey)
  return withStack(state, state.selected, [...beneath, keys.entry(target, state.selected)], keys)
}

const link = (state: NavState, target: Resolved): NavState => {
  const owner = tabOwning(state.tabs, target.address)
  const tab = state.tabs.find(item => item.key === (owner ?? homeKey(state.tabs)))
  if (!tab) return state
  if (stackOf(state, tab.key).at(-1)?.address === target.address) return { ...state, selected: tab.key, sheet: null }
  const keys = new Keys(state.nextKey)
  const stack = visited(stackOf(state, tab.key), chainTo(tab, target, state.layout), tab.key, keys)
  return { ...withStack(state, tab.key, stack, keys), selected: tab.key, sheet: null }
}

const open = (state: NavState, address: string, intent: OpenIntent): NavState => {
  const target = resolveAddress(address, state.layout)
  if (!target || !state.tabs.length) return state
  if (target.presenter === 'sheet' || intent === 'sheet') {
    if (state.sheet?.address === target.address) return state
    const keys = new Keys(state.nextKey)
    return { ...state, sheet: keys.entry(target, state.selected), nextKey: keys.value }
  }
  const bare = state.sheet ? { ...state, sheet: null } : state
  if (intent === 'tab') return openRoot(bare, target) ?? link(bare, target)
  if (intent === 'replace') return stepAside(bare, target)
  // A section's own root, asked for by name, is that tab and never a copy of it in this one. A project
  // that also has a shortcut opens where it was tapped, so Back returns there.
  const sections = bare.tabs.filter(tab => !tab.key.startsWith('project:'))
  const top = topOf(bare)
  const self = top !== null && pathnameOf(top.address) === pathnameOf(target.address)
  return (self ? null : openRoot(bare, target, sections)) ?? push(bare, target)
}

const relayout = (state: NavState, layout: CoreLayout): NavState => {
  if (layout.platform === state.layout.platform && layout.besideList === state.layout.besideList
    && layout.clientsColumn === state.layout.clientsColumn) return state
  const keys = new Keys(state.nextKey)
  const stacks: Record<string, readonly NavEntry[]> = {}
  for (const tab of state.tabs) {
    const root = rootOf(tab, layout)
    const wasRoot = pathnameOf(rootOf(tab, state.layout).address)
    const entries = stackOf(state, tab.key).map(entry => {
      const next = resolveAddress(entry.address, layout)
      return next && next.presenter !== 'sheet' ? { ...entry, ...next } : entry
    })
    const [first, second] = entries
    if (besideList(layout, tab.key)) {
      stacks[tab.key] = second && sharesFloor(first, second) ? entries.slice(1) : entries
    } else {
      const rooted = pathnameOf(first?.address ?? '') === pathnameOf(root.address)
      // A first page nobody chose steps aside for the list it stood beside.
      const untouched = entries.length === 1 && pathnameOf(first?.address ?? '') === wasRoot
      stacks[tab.key] = rooted ? entries
        : [keys.entry(root, tab.key), ...(untouched ? [] : entries)]
    }
  }
  return { ...state, layout, stacks, nextKey: keys.value }
}

const back = (state: NavState): NavState => {
  if (state.sheet) return { ...state, sheet: null }
  const stack = stackOf(state)
  if (stack.length > 1) return withStack(state, state.selected, stack.slice(0, -1))
  const home = homeKey(state.tabs)
  return home && state.selected !== home ? { ...state, selected: home } : state
}

/** The visit keeps its place, so Back leaves it like any other screen. A sheet has no place, and takes one. */
const missing = (state: NavState, key: string): NavState => {
  if (state.sheet?.key === key) {
    const keys = new Keys(state.nextKey)
    const { address } = state.sheet
    const entry = keys.entry({ address, presenter: 'page', missing: true }, state.selected)
    return { ...withStack(state, state.selected, [...stackOf(state), entry], keys), sheet: null }
  }
  for (const { key: tab } of state.tabs) {
    const stack = stackOf(state, tab)
    if (!stack.some(entry => entry.key === key && !entry.missing)) continue
    return withStack(state, tab, stack.map(entry => entry.key === key ? { ...entry, missing: true } : entry))
  }
  return state
}

/** A screen still open anywhere is uncovered; one that is gone is reached the way a link reaches it. */
const revisit = (state: NavState, target: Resolved): NavState => {
  const tabs = [state.selected, ...state.tabs.map(tab => tab.key).filter(key => key !== state.selected)]
  for (const tab of tabs) {
    const stack = stackOf(state, tab)
    const at = stack.findIndex(entry => entry.address === target.address)
    if (at >= 0) return { ...withStack(state, tab, stack.slice(0, at + 1)), selected: tab, sheet: null }
  }
  return openRoot({ ...state, sheet: null }, target) ?? link(state, target)
}

/** Returns the same object when nothing changed, which is how a caller learns that Back was not used. */
export const reduceNavigation = (state: NavState, action: NavAction): NavState => {
  switch (action.type) {
    case 'reset': return reset(state, action)
    case 'tabs': return setTabs(state, action.tabs)
    case 'layout': return relayout(state, action.layout)
    case 'open': return open(state, action.address, action.intent)
    case 'link': {
      const target = resolveAddress(action.address, state.layout)
      if (!target || !state.tabs.length) return state
      if (target.presenter === 'sheet') return open(state, action.address, 'sheet')
      return openRoot({ ...state, sheet: null }, target) ?? link(state, target)
    }
    case 'revisit': {
      const target = resolveAddress(action.address, state.layout)
      return target && state.tabs.length ? revisit(state, target) : state
    }
    case 'back': return back(state)
    case 'popped': {
      const stack = stackOf(state)
      const at = stack.findIndex(entry => entry.key === action.key)
      return at < 0 || at === stack.length - 1 ? state : withStack(state, state.selected, stack.slice(0, at + 1))
    }
    case 'close-sheet': return state.sheet?.key === action.key ? { ...state, sheet: null } : state
    case 'missing': return missing(state, action.key)
    case 'select': {
      if (!state.tabs.some(tab => tab.key === action.tab)) return state
      if (action.tab !== state.selected) return { ...state, selected: action.tab, sheet: null }
      const stack = stackOf(state)
      const bare = state.sheet ? { ...state, sheet: null } : state
      return stack.length > 1 ? withStack(bare, state.selected, stack.slice(0, 1)) : bare
    }
  }
}

export const snapshotOf = (state: NavState): NavSnapshot => ({
  version: 1, selected: state.selected,
  stacks: Object.fromEntries(state.tabs.map(tab =>
    [tab.key, stackOf(state, tab.key).filter(entry => !entry.missing).map(entry => entry.address)])),
})

export const parseSnapshot = (value: unknown): NavSnapshot | null => {
  if (typeof value !== 'object' || value === null) return null
  const { version, selected, stacks } = value as Record<string, unknown>
  if (version !== 1 || typeof selected !== 'string' || typeof stacks !== 'object' || stacks === null) return null
  const entries = Object.entries(stacks)
  if (!entries.every(([, stack]) => Array.isArray(stack) && stack.length <= MAX_ENTRIES
    && stack.every(address => typeof address === 'string'))) return null
  return { version, selected, stacks: Object.fromEntries(entries) as Record<string, string[]> }
}

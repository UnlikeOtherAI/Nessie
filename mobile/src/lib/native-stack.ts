import type { ScreenBar, ScreenBarItem, ScreenBarMenuEntry } from '@nessie/screen-bar'
import type { NativeCopy } from '../i18n/native'
import type { NativeCreationAction } from './native-shell-layout'
import { nativeScreenBarSlotBudget, partitionNativeScreenBarItems } from './native-screen-bar'
import { SCREEN_BAR_SF_SYMBOLS } from './native-stack-symbols'
import { navigationTabIndex } from './navigation-tabs'
import type { TabDef } from './tabs'

/**
 * What the app's own navigation stack is told, in the order it happened.
 *
 * A system navigation controller draws the screens, and a web page is one more
 * screen in it (docs/navigation/native-stack.md). On an iPhone that is every
 * screen. On an iPad the sections and a section's list have a column of their
 * own, and the stack is the detail beside it. The stack reduces these messages
 * itself, so nothing here decides which screen is on top: this module only
 * translates what the page and the shell said.
 */
export type NativeStackMessage =
  | { t: 'reset'; clearCached?: boolean }
  | { t: 'cachedHome'; endpoint: string }
  | { t: 'destination'; kind: 'menu' | 'chat' | 'web'; key: string; address: string
      parent: string | null; depth: number; generation: string; clientsSplit?: boolean }
  | { t: 'list'; section: string | null }
  | { t: 'sections'; selected: string | null; current: string | null; items: NativeStackSection[]
      creation: NativeStackCreation[]; creationLabel: string }
  | { t: 'retireScope'; generation: string }
  | { t: 'admit'; owner: string; path: string; routeKey: string | null; generation: string }
  | { t: 'home'; owner: string; generation: string }
  | { t: 'retire'; owner: string }
  | { t: 'menu'; owner: string; generation: string; routeKey: string; revision: number; model: unknown
      bounds: NativeStackBounds; own: boolean }
  | { t: 'column'; owner: string; revision: number; model: unknown; bounds: NativeStackBounds }
  | { t: 'panel'; owner: string; revision: number; panel: unknown; bounds: NativeStackBounds }
  | { t: 'regionGone'; owner: string }
  | { t: 'bar'; layerKey: string; bar: NativeStackBar | null }
  | { t: 'change'; id: number; direction: 'back' | 'forward'; from: string; to: string }
  | { t: 'painted'; id?: number; key?: string }
  | { t: 'state'; layerKey: string; swipeBack: boolean }
  | { t: 'overlay'; open: boolean }
  /**
   * A tab the person chose. With `path` the stack shows the tab's first screen by itself, before the page
   * is there; `endpoint` names the server whose kept screens those are.
   */
  | { t: 'tab'; key: string; reselect: boolean; path?: string; endpoint?: string }
  /** The team the page was just asked to open, so its home can be up while it does. An empty team: none. */
  | { t: 'team'; user: string | null; organization: string; team: string; name?: string; photo?: string }

/** `endpoint` is null where the stack does not draw the tabs itself, and only follows the page. */
export const nativeStackTab = (
  tab: TabDef | undefined, reselect: boolean, endpoint: string | null,
): Extract<NativeStackMessage, { t: 'tab' }> => ({
  t: 'tab', key: tab?.key ?? '', reselect, ...(tab && endpoint && !reselect ? { path: tab.path, endpoint } : {}),
})

export type NativeStackBounds = { left: number; top: number; width: number; height: number }

/** One row of the iPad's sections column. */
export type NativeStackSection = { key: string; title: string; symbol: string; badge: number }

/** One thing the iPad's list column offers to create. */
export type NativeStackCreation = { id: NativeCreationAction; label: string; symbol: string }

export type NativeStackBarEntry =
  | { kind: 'item'; id: string; label: string; symbol: string | null; checked: boolean | null
      disabled: boolean; detail: string | null }
  | { kind: 'separator'; id: string }
  | { kind: 'note'; id: string; label: string }

export type NativeStackBarItem = {
  id: string
  kind: ScreenBarItem['kind']
  label: string
  symbol: string | null
  primary: boolean
  disabled: boolean
  selected: boolean
  checked: boolean
  danger: boolean
  badge: number
  entries: NativeStackBarEntry[]
}

/** A screen-bar descriptor resolved for the system navigation bar. */
export type NativeStackBar = {
  title: string
  subtitle: string | null
  leading: 'back' | 'team' | null
  leadingLabel: string | null
  /** Shown in the bar, in the descriptor's order. */
  items: NativeStackBarItem[]
  /** Folded into the bar's More menu, in the descriptor's order. */
  overflow: NativeStackBarItem[]
}

const entry = (value: ScreenBarMenuEntry): NativeStackBarEntry => value.kind === 'item' ? {
  kind: 'item', id: value.id, label: value.label,
  symbol: value.icon === null ? null : SCREEN_BAR_SF_SYMBOLS[value.icon],
  checked: value.checked, disabled: value.disabled, detail: value.detail,
} : value

const item = (value: ScreenBarItem): NativeStackBarItem => ({
  id: value.id,
  kind: value.kind,
  label: value.accessibilityLabel ?? value.label,
  symbol: value.icon === null ? null : SCREEN_BAR_SF_SYMBOLS[value.icon],
  primary: value.primary,
  disabled: value.disabled,
  selected: value.selected,
  checked: value.kind === 'toggle' || value.kind === 'focus' ? value.checked : false,
  danger: value.tone === 'danger',
  badge: value.badge !== null && value.badge > 0 ? value.badge : 0,
  entries: value.kind === 'menu' ? value.entries.map(entry) : [],
})

/** A detail column has room for more controls than a phone's bar; the list column for fewer. */
export const PAD_DETAIL_BAR_SLOTS = 5
export const PAD_LIST_BAR_SLOTS = 2

/**
 * The same width rules the React Native bar used, so nothing moves between the
 * two. An iPad's columns name their own number of controls instead of a width.
 */
export const nativeStackBar = (bar: ScreenBar, width: number, slots?: number): NativeStackBar => {
  const { visible, overflow } = partitionNativeScreenBarItems(
    bar.items, slots ?? nativeScreenBarSlotBudget(width, bar.leading),
  )
  return {
    title: bar.title,
    subtitle: bar.subtitle,
    leading: bar.leading?.kind ?? null,
    leadingLabel: bar.leading?.label ?? null,
    items: visible.map(item),
    overflow: overflow.map(item),
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `nessie:stack-change`, `nessie:stack-painted` and `nessie:stack-state`, or null. */
export const parseNativeStackMessage = (message: unknown): NativeStackMessage | null => {
  if (!isRecord(message)) return null
  if (message.type === 'nessie:stack-change') {
    const { id, direction, from, to } = message
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return null
    if (direction !== 'back' && direction !== 'forward') return null
    if (typeof from !== 'string' || typeof to !== 'string' || !from || !to) return null
    return { t: 'change', id, direction, from, to }
  }
  if (message.type === 'nessie:stack-painted') {
    if (typeof message.id === 'number' && Number.isSafeInteger(message.id)) return { t: 'painted', id: message.id }
    if (typeof message.key === 'string' && message.key) return { t: 'painted', key: message.key }
    return null
  }
  if (message.type === 'nessie:stack-state') {
    if (typeof message.layerKey !== 'string' || !message.layerKey) return null
    return { t: 'state', layerKey: message.layerKey, swipeBack: message.swipeBack === true }
  }
  if (message.type === 'nessie:stack-list') {
    if (message.section === null) return { t: 'list', section: null }
    return typeof message.section === 'string' && message.section ? { t: 'list', section: message.section } : null
  }
  return null
}

const CREATION_SYMBOLS: Record<NativeCreationAction, string> = {
  message: 'square.and.pencil', project: 'folder.badge.plus', channel: 'number', agent: 'sparkles',
  ticket: 'ticket',
}

/**
 * The iPad's sections column: the shell's own tabs in the person's order, what
 * waits in each, and what its list column offers to create. `selected` is the
 * section the person chose; `current` is the one the page stands in, which
 * trails it while the page is on its way there and differs while Search is open.
 */
export const nativeStackSections = (
  tabs: readonly TabDef[], index: number, page: { section: string; path: string | null },
  badges: Partial<Record<string, number>>, copy: NativeCopy, offersTicket: boolean, offersProject = true,
): Extract<NativeStackMessage, { t: 'sections' }> => {
  const actions: NativeCreationAction[] = [
    'message', 'channel', ...(offersProject ? ['project' as const] : []), 'agent',
    ...(offersTicket ? ['ticket' as const] : []),
  ]
  return {
    t: 'sections',
    selected: tabs[index]?.key ?? null,
    current: tabs[navigationTabIndex(tabs, page.section, page.path)]?.key ?? null,
    items: tabs.map((tab) => ({
      key: tab.key, title: tab.title, symbol: tab.sfSymbol, badge: Math.max(0, badges[tab.key] ?? 0),
    })),
    creation: actions.map((id) => ({ id, label: copy.creation[id], symbol: CREATION_SYMBOLS[id] })),
    creationLabel: copy.creation.openMenu,
  }
}

const CREATION_ACTIONS: readonly string[] = ['message', 'project', 'channel', 'agent', 'ticket']
export const isNativeCreationAction = (value: string): value is NativeCreationAction =>
  CREATION_ACTIONS.includes(value)

/** The name the stack finds the admin WebView by (`WebViewKeeper.wrapperIdentifier`). */
export const NATIVE_STACK_WEBVIEW_ID = 'nessie-admin-webview'

/** What the stack reports back, so the shell's own chrome matches the screen on top. */
export type NativeStackTop = { kind: 'home' | 'menu' | 'chat' | 'web' | 'none'; depth: number; bar: boolean }

export const NATIVE_STACK_IDLE: NativeStackTop = { kind: 'none', depth: 0, bar: false }

export const parseNativeStackTop = (value: string): NativeStackTop | null => {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed)) return null
    const { kind, depth, bar } = parsed
    if (kind !== 'home' && kind !== 'menu' && kind !== 'chat' && kind !== 'web' && kind !== 'none') return null
    if (typeof depth !== 'number' || !Number.isSafeInteger(depth) || depth < 0) return null
    return { kind, depth, bar: bar === true }
  } catch { return null }
}

/** A section list is navigation-coloured; a conversation or a page is the work surface. */
export const nativeStackTopIsList = (top: NativeStackTop): boolean => top.kind === 'home' || top.kind === 'menu'

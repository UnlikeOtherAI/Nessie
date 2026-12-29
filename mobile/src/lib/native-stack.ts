import type { HistoryChrome } from '../core/navigation/history-bar'
import type { NativeCopy } from '../i18n/native'
import type { CreationOffers, NativeCreationAction } from './native-creation-menu'
import type { TabDef } from './tabs'

/**
 * What the app core tells the iOS navigation stack, in the order it happened
 * (`PhoneStackMessage.swift`). A system navigation controller draws the screens
 * (docs/navigation/native-stack.md). On an iPhone that is every screen. On an
 * iPad the sections and a section's list have a column of their own, and the
 * stack is the detail beside it. `StackPublisher` works the messages out.
 */
export type NativeStackMessage =
  | { t: 'cachedHome'; endpoint: string }
  | { t: 'reset'; clearCached?: boolean }
  | { t: 'home'; owner: string; generation: string }
  | { t: 'menu'; owner: string; generation: string; revision: number; model: unknown; own: boolean }
  | { t: 'list'; section: string | null; owner?: string; generation?: string }
  | { t: 'sections'; selected: string | null; items: NativeStackSection[]
      creation: NativeStackCreation[]; creationLabel: string }
  /** The bar over a list column. */
  | { t: 'bar'; bar: NativeStackBar }
  /** Back, forward, recent conversations and help, under the iPad's list column. */
  | { t: 'history'; history: HistoryChrome }
  | NativeStackHistory

/**
 * The open tab's whole history, oldest first. `answered` is the number of the
 * last request the core had seen: the stack ignores an answer that is older
 * than what the person has done since. `live` names every visit whose screen
 * stays built, those of the other recent tabs included.
 */
export type NativeStackHistory = {
  t: 'stack'; answered: number; generation: string; tab: string; entries: NativeStackEntry[]; live: string[]
  clientsSplit?: boolean
}

export type NativeStackEntry = {
  /** `floor` is the empty detail beside the iPad's Channels list; `deferred` is an evicted buried screen stub. */
  kind: 'home' | 'menu' | 'page' | 'floor' | 'deferred' | 'missing'
  key: string
  address: string
  owner?: string
  title?: string
  message?: string
  bar?: NativeStackBar
}

/** One row of the iPad's sections column. */
export type NativeStackSection = { key: string; title: string; symbol: string; badge: number }

/** One thing the iPad's list column offers to create. */
export type NativeStackCreation = { id: NativeCreationAction; label: string; symbol: string }

/**
 * What leads the bar over a list: the team where the list is a tab's root, Back where another screen opened it.
 * A list beside the section's own column has neither, because that column has the team and the account.
 */
export type MenuLeading = 'back' | 'beside' | 'team'

/** What the system navigation bar shows over a list: the account, and the team or Back. */
export type NativeStackBar = {
  title: string
  leading: MenuLeading
  teamLabel: string
  accountLabel: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const CREATION_SYMBOLS: Record<NativeCreationAction, string> = {
  message: 'square.and.pencil', project: 'folder.badge.plus', channel: 'number', agent: 'sparkles',
  ticket: 'ticket', website: 'globe',
}

/**
 * The iPad's sections column: the tabs in the person's order, what waits in
 * each, and what its list column offers to create.
 */
export const nativeStackSections = (
  tabs: readonly TabDef[], chosen: string, badges: Partial<Record<string, number>>, copy: NativeCopy,
  offers: CreationOffers,
): Extract<NativeStackMessage, { t: 'sections' }> => {
  const actions: NativeCreationAction[] = [
    'message', 'channel', ...(['project', 'website', 'agent', 'ticket'] as const).filter(action => offers[action]),
  ]
  return {
    t: 'sections',
    selected: tabs.find(tab => tab.key === chosen)?.key ?? null,
    items: tabs.map((tab) => ({
      key: tab.key, title: tab.title, symbol: tab.sfSymbol, badge: Math.max(0, badges[tab.key] ?? 0),
    })),
    creation: actions.map((id) => ({ id, label: copy.creation[id], symbol: CREATION_SYMBOLS[id] })),
    creationLabel: copy.creation.openMenu,
  }
}

/** What the stack reports back, so the frame around it matches the screen on top. */
export type NativeStackTop = { kind: 'home' | 'menu' | 'chat' | 'none'; depth: number; bar: boolean }

export const NATIVE_STACK_IDLE: NativeStackTop = { kind: 'none', depth: 0, bar: false }

export const parseNativeStackTop = (value: string): NativeStackTop | null => {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed)) return null
    const { kind, depth, bar } = parsed
    if (kind !== 'home' && kind !== 'menu' && kind !== 'chat' && kind !== 'none') return null
    if (typeof depth !== 'number' || !Number.isSafeInteger(depth) || depth < 0) return null
    return { kind, depth, bar: bar === true }
  } catch { return null }
}

/** A section list is navigation-coloured; every other screen is the work surface. */
export const nativeStackTopIsList = (top: NativeStackTop): boolean => top.kind === 'home' || top.kind === 'menu'

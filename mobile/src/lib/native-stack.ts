import type { ScreenBar, ScreenBarItem, ScreenBarMenuEntry } from '@nessie/screen-bar'
import { nativeScreenBarSlotBudget, partitionNativeScreenBarItems } from './native-screen-bar'
import { SCREEN_BAR_SF_SYMBOLS } from './native-stack-symbols'

/**
 * What the iPhone's own navigation stack is told, in the order it happened.
 *
 * One system navigation controller draws every phone screen, and a web page is
 * one more screen in it (docs/navigation/native-shell.md → "Native stack").
 * The stack reduces these messages itself, so nothing here decides which
 * screen is on top: this module only translates what the page said.
 */
export type NativeStackMessage =
  | { t: 'reset' }
  | { t: 'destination'; kind: 'menu' | 'chat' | 'web'; key: string; address: string
      parent: string | null; generation: string }
  | { t: 'retireScope'; generation: string }
  | { t: 'admit'; owner: string; path: string; routeKey: string | null; generation: string }
  | { t: 'home'; owner: string; generation: string }
  | { t: 'retire'; owner: string }
  | { t: 'menu'; owner: string; generation: string; routeKey: string; revision: number; model: unknown
      bounds: NativeStackBounds }
  | { t: 'column'; owner: string; revision: number; model: unknown; bounds: NativeStackBounds }
  | { t: 'panel'; owner: string; revision: number; panel: unknown; bounds: NativeStackBounds }
  | { t: 'regionGone'; owner: string }
  | { t: 'bar'; layerKey: string; bar: NativeStackBar | null }
  | { t: 'change'; id: number; direction: 'back' | 'forward'; from: string; to: string }
  | { t: 'painted'; id?: number; key?: string }
  | { t: 'state'; layerKey: string; swipeBack: boolean }
  | { t: 'overlay'; open: boolean }
  | { t: 'tab'; key: string; reselect: boolean }

export type NativeStackBounds = { left: number; top: number; width: number; height: number }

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

/** The same width rules the React Native bar used, so nothing moves between the two. */
export const nativeStackBar = (bar: ScreenBar, width: number): NativeStackBar => {
  const { visible, overflow } = partitionNativeScreenBarItems(
    bar.items, nativeScreenBarSlotBudget(width, bar.leading),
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
  return null
}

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

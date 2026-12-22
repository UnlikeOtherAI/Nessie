import { parseScreenBarMessage, type ScreenBarMessage } from '@nessie/screen-bar'

import { SCREEN_SECTIONS as SCREEN_SECTION_LIST } from './navigation-tabs'
import type { FamilyTabKey } from './tabs'

/** The `nessie:haptic` bridge message's coarse feedback kinds. */
export type HapticKind = 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning' | 'error'

/** The `nessie:screen` bridge message's section — mirrors `TabKey` (tabs.ts), family sections included. */
export type ScreenSection = 'channels' | 'comms' | 'finance' | 'projects' | 'dev' | 'knowledge' | 'tables' | 'admin'
  | 'search' | FamilyTabKey

/**
 * The `nessie:list-column` bridge message's section — the five shell sections
 * that own a pinned secondary navigation column (`SidebarSection` in
 * admin/src/layouts/admin-shell/ResizableSidebar.tsx). Deliberately not
 * `ScreenSection`: Search has no column of its own.
 */
export type ListColumnSection = 'channels' | 'comms' | 'projects' | 'knowledge' | 'admin'

/** The `nessie:screen` bridge message's screen node type, from the surface registry. */
export type ScreenType = 'root' | 'detail' | 'nested' | 'tabHost' | 'flow'

/** Messages emitted by the hosted admin across the persistent WebView bridge. */
export type NativeShellMessage = {
  shortcuts?: unknown
  tabs?: unknown
  accent?: string
  direction?: string
  durationMs?: number
  from?: string
  to?: string
  layerKey?: string | null
  bar?: unknown
  accentStrong?: string
  active?: boolean
  authorizationUrl?: string
  /** `theme`: atomic backdrop colour carried alongside the chrome palette. */
  background?: string
  /** `nessie:external-auth`: the return the page asked the provider for; absent from older pages. */
  callbackUrl?: unknown
  badges?: Record<string, number>
  depth?: number
  hasBack?: boolean
  hasBackDepth?: boolean
  haptic?: HapticKind
  color?: string
  /** `theme`: `'page'` when the admin resolved the chrome palette, focus mode included. */
  chromeSource?: string
  /** `theme`: cached visual focus-mode state persisted for cold-start chrome. */
  focusModeEnabled?: boolean
  headerSurface?: string
  headerText?: string
  /** `nessie:app-icon`'s chosen Home Screen icon — see native-app-icon.ts. */
  icon?: string
  inactive?: string
  /** Current admin language for native wrapper chrome. */
  language?: string
  id?: number
  left?: number
  /** `theme`: the navigation list the creation control floats over. */
  chatColors?: Record<string, string>
  listSurface?: string
  listText?: string
  listTextMuted?: string
  right?: number
  /** Correlates an awaited connector authorization open with its admin caller. */
  requestId?: string
  name?: string
  path?: string
  screenType?: string
  scheme?: string
  // Null-able because `nessie:list-column` says "no pinned column" with it.
  section?: string | null
  state?: string
  /**
   * `nessie:creation-options`: the page draws a dialog of its own, which shows over a native screen.
   * A page that never says is judged by `suspended`, which also counts what the app drew.
   */
  dialog?: boolean
  /** `nessie:creation-options`: a dialog covers the page, so the creation control stands down. */
  suspended?: boolean
  surface?: string
  text?: string
  textMuted?: string
  /** `nessie:creation-options`: the person has a project to put a ticket in. */
  ticket?: boolean
  /** `nessie:creation-options`: the selected team lets the person create a project. */
  project?: boolean
  title?: string
  onAccent?: string
  type?: string
  url?: string
  userId?: string
  userAvatarUrl?: string
  userFocusMode?: boolean
  userName?: string
  userPresence?: 'away' | 'offline' | 'online'
  userStatusEmoji?: string
  /** `nessie:voice-call-start`'s provisioning payload — see native-voice-call.ts. */
  ownerKey?: string
  generation?: string
  voiceCall?: unknown
  muted?: boolean
  nativePicker?: boolean
  teamContextId?: string
  teamAvatarUrl?: string
  /** `nessie:team`: the admin's avatar revision, bumped by an upload or removal. */
  teamAvatarRevision?: number
}

const SCREEN_SECTIONS: ReadonlySet<string> = new Set<string>(SCREEN_SECTION_LIST)

const SCREEN_TYPES: ReadonlySet<string> = new Set<ScreenType>([
  'root',
  'detail',
  'nested',
  'tabHost',
  'flow',
])

export type ScreenMessage = NativeShellMessage & {
  depth: number
  hasBack: boolean
  path: string
  screenType: ScreenType
  section: ScreenSection
  title: string
  type: 'nessie:screen'
}

/**
 * The admin already knows which section, and what kind of screen, it is
 * standing on — this replaces the shell's own path matching (tabs.ts
 * `tabIndexForSection`). The screen's own node type travels as `screenType`
 * on the wire rather than `type`, because `type` is already the bridge
 * message's own discriminant (`'nessie:screen'`).
 */
export const isScreenMessage = (message: NativeShellMessage): message is ScreenMessage =>
  message.type === 'nessie:screen'
  && typeof message.path === 'string'
  && typeof message.title === 'string'
  && typeof message.section === 'string' && SCREEN_SECTIONS.has(message.section)
  && typeof message.screenType === 'string' && SCREEN_TYPES.has(message.screenType)
  && typeof message.depth === 'number'
  && typeof message.hasBack === 'boolean'

const LIST_COLUMN_SECTIONS: ReadonlySet<string> = new Set<ListColumnSection>([
  'channels',
  'comms',
  'projects',
  'knowledge',
  'admin',
])

/**
 * `nessie:list-column` — where the pinned secondary navigation column stands,
 * in the WebView's own coordinates, and which section it belongs to.
 *
 * The shell cannot derive this: the column is resizable, its width is a
 * per-section preference, and only the document knows where it ended up. A
 * `section` of null is the admin saying there is no pinned column — a phone
 * layout, or a route that has none — and is what retires native chrome drawn
 * over it.
 */
export type ListColumnMessage = NativeShellMessage & {
  left: number
  right: number
  section: ListColumnSection | null
  type: 'nessie:list-column'
}

/**
 * A retirement (`section: null`) carries no geometry worth reading, and the
 * admin sends it as a zero rect. Demanding a positive width of it refused the
 * one message that takes native chrome down, so chrome placed on the channels
 * column stayed over a section that no longer had a column at all. Geometry is
 * therefore only required of a column that is actually standing.
 */
export const isListColumnMessage = (message: NativeShellMessage): message is ListColumnMessage =>
  message.type === 'nessie:list-column'
  && (message.section === null
    ? true
    : typeof message.section === 'string'
      && LIST_COLUMN_SECTIONS.has(message.section)
      && typeof message.left === 'number' && Number.isFinite(message.left)
      && typeof message.right === 'number' && Number.isFinite(message.right)
      && message.right > message.left)

export type AttentionMessage = NativeShellMessage & {
  badges: Record<string, number>
  type: 'nessie:attention'
}

/** A badge count per section; a section the admin omits reads as 0 — see native-shell-presentation.ts. */
export const isAttentionMessage = (message: NativeShellMessage): message is AttentionMessage =>
  message.type === 'nessie:attention'
  && typeof message.badges === 'object'
  && message.badges !== null

/** Screen-bar data and parsing belong to the shared package. */
export const isScreenBarMessage = (message: NativeShellMessage): message is ScreenBarMessage =>
  parseScreenBarMessage(message) !== null

/**
 * `nessie:screen-transition` — the stack is moving, so the bar moves with it.
 *
 * `from` and `to` are layer keys. The bar cannot animate off `nessie:screen-bar`
 * alone: that says which layer is current, not that it is changing, and on a
 * forward push it arrives before the incoming layer has mounted. The incoming
 * descriptor may therefore not have been posted yet — that lane fills late
 * rather than restarting the animation.
 */
export type ScreenTransitionMessage = NativeShellMessage & {
  direction: 'back' | 'forward'
  durationMs: number
  from: string
  to: string
  type: 'nessie:screen-transition'
}

export const isScreenTransitionMessage = (
  message: NativeShellMessage,
): message is ScreenTransitionMessage =>
  message.type === 'nessie:screen-transition'
  && (message.direction === 'back' || message.direction === 'forward')
  && typeof message.durationMs === 'number'
  && Number.isFinite(message.durationMs)
  && typeof message.from === 'string'
  && typeof message.to === 'string'

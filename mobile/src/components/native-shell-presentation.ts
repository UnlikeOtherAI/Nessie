import { DEFAULT_TOOLBAR_STATE, type ToolbarState } from './native-toolbar-state'
import { statusBarStyleForScheme } from '../lib/status-bar'
import { DEFAULT_BG, parseRgb } from '../lib/webview-inject'
import {
  isListColumnMessage,
  type ListColumnSection,
  type NativeShellMessage,
} from '../lib/native-shell-message'
import { TABS, type TabKey } from '../lib/tabs'

type NativeAccount = {
  avatarUrl: string | null
  focusModeEnabled: boolean
  name: string | null
  presence: 'away' | 'offline' | 'online'
  statusEmoji: string | null
}

// A badge count per tab section. `nessie:attention` reports `{ badges: {
// [section]: count } }`; a section it omits — including one it does not know
// about yet — reads as 0 rather than being dropped or crashing the reducer.
export type AttentionBadges = Record<TabKey, number>

/**
 * Where the admin's pinned secondary navigation column stands, in the
 * WebView's own coordinates, and which section it belongs to. Null until the
 * admin reports one, and again whenever the layout has none — a phone stack,
 * or a route without a column.
 */
export type NativeListColumn = {
  left: number
  right: number
  section: ListColumnSection
}

export type NativeShellPresentation = {
  accent: string
  attentionBadges: AttentionBadges
  background: string
  chromeSurface: string
  /** `nessie:creation-options`: the creation sheet may offer Ticket. */
  creationOffersTicket: boolean
  /** `nessie:creation-options`: a web dialog covers the page, so the control is hidden. */
  creationSuspended: boolean
  inactive: string
  listColumn: NativeListColumn | null
  /**
   * The navigation list the creation control floats over, read off the list by
   * the admin. Null until an admin that publishes it says so.
   */
  listSurface: string | null
  listText: string | null
  listTextMuted: string | null
  nativeAccount: NativeAccount
  /**
   * The latest `theme` came from the admin's own chrome palette, which already
   * reflects focus mode, so the shell's fallback focus palette must not apply.
   */
  pageOwnsChrome: boolean
  phoneHeaderSurface: string
  phoneHeaderText: string
  phoneOnAccent: string
  phoneText: string
  phoneTextMuted: string
  statusBarStyle: 'dark' | 'light'
  strongAccent: string
  toolbarState: ToolbarState
  teamAvatarUrl: string | null
  /** Bumped by the admin after a team avatar upload, whose URL does not change. */
  teamAvatarRevision: number
  teamName: string | null
}

const zeroAttentionBadges = (): AttentionBadges =>
  Object.fromEntries(TABS.map((tab) => [tab.key, 0])) as AttentionBadges

export const DEFAULT_NATIVE_SHELL_PRESENTATION: NativeShellPresentation = {
  accent: '#7c3aed',
  attentionBadges: zeroAttentionBadges(),
  background: DEFAULT_BG,
  chromeSurface: '#222629',
  creationOffersTicket: false,
  creationSuspended: false,
  inactive: '#8a8f98',
  listColumn: null,
  listSurface: null,
  listText: null,
  listTextMuted: null,
  nativeAccount: { avatarUrl: null, focusModeEnabled: false, name: null, presence: 'offline', statusEmoji: null },
  pageOwnsChrome: false,
  phoneHeaderSurface: '#2b2018',
  phoneHeaderText: '#fffdf8',
  phoneOnAccent: '#fffdf8',
  phoneText: '#2b2018',
  phoneTextMuted: '#74665b',
  statusBarStyle: 'light',
  strongAccent: '#5b21b6',
  toolbarState: DEFAULT_TOOLBAR_STATE,
  teamAvatarUrl: null,
  teamAvatarRevision: 0,
  teamName: null,
}

const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null

const badgeCount = (value: unknown): number =>
  typeof value === 'number' && value > 0 ? Math.floor(value) : 0

// Defensive per section: an omitted, unrecognized, or malformed section reads
// as 0 rather than being dropped or crashing the reducer.
const attentionBadges = (message: NativeShellMessage): AttentionBadges => {
  const source = message.badges ?? {}
  return Object.fromEntries(
    TABS.map((tab) => [tab.key, badgeCount(source[tab.key])]),
  ) as AttentionBadges
}

export const nativeAttentionTotal = (message: NativeShellMessage): number => {
  const badges = attentionBadges(message)
  return TABS.reduce((total, tab) => total + badges[tab.key], 0)
}

export const isNativeShellPresentationMessage = (message: NativeShellMessage): boolean =>
  message.type === 'bg'
  || message.type === 'theme'
  || message.type === 'nessie:account'
  || message.type === 'nessie:attention'
  || message.type === 'nessie:creation-options'
  || message.type === 'nessie:list-column'
  || message.type === 'nessie:toolbar-state'
  || message.type === 'nessie:team'
  // LEGACY_NATIVE_SHELL: an admin bundle predating the workspace->team rename.
  || message.type === 'nessie:workspace'

export const reduceNativeShellPresentation = (
  current: NativeShellPresentation,
  message: NativeShellMessage,
): NativeShellPresentation => {
  if (message.type === 'bg' && typeof message.color === 'string') {
    const rgb = parseRgb(message.color)
    return rgb && rgb[3] !== 0 ? { ...current, background: message.color } : current
  }
  if (message.type === 'theme') {
    return {
      ...current,
      accent: optionalText(message.accent) ?? current.accent,
      chromeSurface: optionalText(message.surface) ?? current.chromeSurface,
      inactive: optionalText(message.inactive) ?? current.inactive,
      // Posted only while the list is mounted: a palette read without it keeps
      // the last list the sheet was drawn over.
      listSurface: optionalText(message.listSurface) ?? current.listSurface,
      listText: optionalText(message.listText) ?? current.listText,
      listTextMuted: optionalText(message.listTextMuted) ?? current.listTextMuted,
      pageOwnsChrome: message.chromeSource === 'page',
      phoneHeaderSurface: optionalText(message.headerSurface) ?? current.phoneHeaderSurface,
      phoneHeaderText: optionalText(message.headerText) ?? current.phoneHeaderText,
      phoneOnAccent: optionalText(message.onAccent) ?? current.phoneOnAccent,
      phoneText: optionalText(message.text) ?? current.phoneText,
      phoneTextMuted: optionalText(message.textMuted) ?? current.phoneTextMuted,
      statusBarStyle: statusBarStyleForScheme(message.scheme) ?? current.statusBarStyle,
      strongAccent: optionalText(message.accentStrong) ?? current.strongAccent,
    }
  }
  if (message.type === 'nessie:account') {
    return {
      ...current,
      nativeAccount: {
        avatarUrl: optionalText(message.userAvatarUrl),
        focusModeEnabled: message.userFocusMode === true,
        name: optionalText(message.userName),
        presence: message.userPresence === 'online' || message.userPresence === 'away'
          ? message.userPresence
          : 'offline',
        statusEmoji: optionalText(message.userStatusEmoji),
      },
    }
  }
  if (message.type === 'nessie:attention') {
    return { ...current, attentionBadges: attentionBadges(message) }
  }
  if (message.type === 'nessie:creation-options') {
    return {
      ...current,
      creationOffersTicket: message.ticket === true,
      creationSuspended: message.suspended === true,
    }
  }
  // A malformed column is refused rather than retiring the one on screen: the
  // chrome drawn over it would vanish on a message nobody can read.
  if (message.type === 'nessie:list-column') {
    if (!isListColumnMessage(message)) return current
    return {
      ...current,
      listColumn: message.section === null
        ? null
        : { left: message.left, right: message.right, section: message.section },
    }
  }
  if (message.type === 'nessie:toolbar-state') {
    return {
      ...current,
      toolbarState: {
        canBack: Boolean(message.canBack),
        canForward: Boolean(message.canForward),
        recentOpen: Boolean(message.recentOpen),
        // Absent from an admin that predates it, and malformed values read
        // as none rather than a badge nobody can explain.
        unreadAlerts: badgeCount(message.unreadAlerts),
      },
    }
  }
  // The legacy type carries the same pair under the old field name. A current
  // admin sends both, so whichever arrives second writes the same values.
  if (message.type === 'nessie:team' || message.type === 'nessie:workspace') {
    return {
      ...current,
      teamAvatarUrl: optionalText(message.teamAvatarUrl ?? message.workspaceAvatarUrl),
      // Only the current message carries the revision; the legacy one that
      // follows it must not reset the counter and trigger a second reload.
      teamAvatarRevision: message.type === 'nessie:team'
        ? badgeCount(message.teamAvatarRevision)
        : current.teamAvatarRevision,
      teamName: optionalText(message.name),
    }
  }
  return current
}

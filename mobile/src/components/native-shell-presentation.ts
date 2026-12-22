import { parseProjectShortcuts, type ProjectShortcut } from '../lib/project-shortcuts'
import { statusBarStyleForScheme } from '../lib/status-bar'
import { isAuthGateRoute } from '../lib/native-shell-layout'
import { DEFAULT_BG, parseRgb } from '../lib/webview-inject'
import {
  isListColumnMessage,
  type ListColumnSection,
  type NativeShellMessage,
} from '../lib/native-shell-message'
import { TABS, type TabKey } from '../lib/tabs'
import type { VariantChrome } from '../lib/variant-identity'

type NativeAccount = {
  userId?: string | null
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
  projectShortcuts: ProjectShortcut[]
  accent: string
  attentionBadges: AttentionBadges
  background: string
  chatColors?: Record<string, string>
  chromeSurface: string
  /** `nessie:creation-options`: the creation sheet may offer Ticket. */
  creationOffersTicket: boolean
  creationOffersProject: boolean
  /** `nessie:creation-options`: a web dialog covers the page, so the control is hidden. */
  creationSuspended: boolean
  /** The page draws a dialog of its own; null from a page that does not say. */
  webDialogOpen: boolean | null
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
  teamContextId?: string | null
  teamAvatarUrl: string | null
  /** Bumped by the admin after a team avatar upload, whose URL does not change. */
  teamAvatarRevision: number
  teamName: string | null
}

const zeroAttentionBadges = (): AttentionBadges =>
  Object.fromEntries(TABS.map((tab) => [tab.key, 0])) as AttentionBadges

export const DEFAULT_NATIVE_SHELL_PRESENTATION: NativeShellPresentation = {
  projectShortcuts: [],
  accent: '#7c3aed',
  attentionBadges: zeroAttentionBadges(),
  background: DEFAULT_BG,
  chromeSurface: '#222629',
  creationOffersTicket: false,
  creationOffersProject: true,
  creationSuspended: false,
  webDialogOpen: null,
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
  teamAvatarUrl: null,
  teamAvatarRevision: 0,
  teamName: null,
}

/** The pre-paint chrome of an app variant; the hosted theme replaces it on first paint. */
export const nativeShellPresentationFor = (chrome: VariantChrome | null): NativeShellPresentation =>
  chrome ? {
    ...DEFAULT_NATIVE_SHELL_PRESENTATION,
    accent: chrome.accent,
    background: chrome.paper,
    chromeSurface: chrome.paper,
    inactive: chrome.muted,
    phoneHeaderSurface: chrome.paper,
    phoneHeaderText: chrome.ink,
    phoneText: chrome.ink,
    phoneTextMuted: chrome.muted,
    statusBarStyle: 'dark',
    strongAccent: chrome.accentStrong,
  } : DEFAULT_NATIVE_SHELL_PRESENTATION

const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null

const validBackground = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const rgb = parseRgb(value)
  return rgb && rgb[3] !== 0 ? value : null
}

const sameRecord = (
  left: Record<string, string> | undefined,
  right: Record<string, string> | undefined,
): boolean => {
  if (left === right) return true
  if (!left || !right) return false
  const leftKeys = Object.keys(left)
  if (leftKeys.length !== Object.keys(right).length) return false
  return leftKeys.every((key) => left[key] === right[key])
}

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
  message.type === 'nessie:project-shortcuts'
  || message.type === 'bg'
  || message.type === 'theme'
  || message.type === 'nessie:account'
  || message.type === 'nessie:attention'
  || message.type === 'nessie:creation-options'
  || message.type === 'nessie:list-column'
  || message.type === 'nessie:team'

/**
 * A document reports its root colours before the admin in it draws its own
 * chrome, and again while that chrome is away between two teams. Those belong to
 * no signed-in screen: a page-owned palette that is up stays until the next one.
 * Sign-in has no chrome of its own, so there the root colours count.
 */
export const shouldAcceptPresentationMessage = (
  current: NativeShellPresentation,
  message: NativeShellMessage,
  context: { chromePublished?: boolean; currentPath: string | null },
): boolean => {
  if (!current.pageOwnsChrome || context.chromePublished) return true
  if (context.currentPath !== null && isAuthGateRoute(context.currentPath)) return true
  return message.type !== 'bg' && (message.type !== 'theme' || message.chromeSource === 'page')
}

/** Follows one WebView document after another and says which of their colours the shell takes. */
export const createDocumentPalette = () => {
  let chromePublished = false
  let refused: NativeShellMessage[] = []
  return {
    documentStarted: (): void => {
      chromePublished = false
      refused = []
    },
    accepts: (current: NativeShellPresentation, message: NativeShellMessage, currentPath: string | null): boolean => {
      if (message.type === 'theme') {
        chromePublished = message.chromeSource === 'page'
        if (chromePublished) refused = []
      }
      if (shouldAcceptPresentationMessage(current, message, { chromePublished, currentPath })) return true
      refused = [...refused.filter(({ type }) => type !== message.type), message]
      return false
    },
    /** The document turned out to be the sign-in page: its colours are not reported again. */
    takeRefused: (): NativeShellMessage[] => {
      const messages = refused
      refused = []
      return messages
    },
  }
}

/**
 * Pure visual startup snapshot persisted for cold-start native chrome.
 * Carries colours, colour scheme, focus mode, the tabs' counts and which rows
 * the creation menu has — never identity, routes or credentials.
 */
export const startupThemeSnapshot = (
  presentation: NativeShellPresentation,
): NativeShellMessage => ({
  type: 'theme',
  accent: presentation.accent,
  accentStrong: presentation.strongAccent,
  background: presentation.background,
  badges: presentation.attentionBadges,
  chatColors: presentation.chatColors,
  chromeSource: presentation.pageOwnsChrome ? 'page' : undefined,
  focusModeEnabled: presentation.nativeAccount.focusModeEnabled,
  headerSurface: presentation.phoneHeaderSurface,
  headerText: presentation.phoneHeaderText,
  inactive: presentation.inactive,
  listSurface: presentation.listSurface ?? undefined,
  listText: presentation.listText ?? undefined,
  listTextMuted: presentation.listTextMuted ?? undefined,
  onAccent: presentation.phoneOnAccent,
  project: presentation.creationOffersProject,
  scheme: presentation.statusBarStyle === 'dark' ? 'light' : 'dark',
  surface: presentation.chromeSurface,
  text: presentation.phoneText,
  textMuted: presentation.phoneTextMuted,
  ticket: presentation.creationOffersTicket,
})

/** What the shell starts with: the palette, the tab counts and the creation menu it closed with. */
export const restoreNativeShellPresentation = (
  current: NativeShellPresentation,
  snapshot: NativeShellMessage,
): NativeShellPresentation => {
  const next = {
    ...reduceNativeShellPresentation(current, snapshot),
    creationOffersProject: snapshot.project ?? current.creationOffersProject,
    creationOffersTicket: snapshot.ticket ?? current.creationOffersTicket,
  }
  return snapshot.badges ? { ...next, attentionBadges: attentionBadges(snapshot) } : next
}

/**
 * Only settled signed-in palettes belong in startup cache; auth-gate pages and
 * provisional non-page reads must never clobber a cached page-owned palette.
 */
export const shouldPersistStartupTheme = (
  previous: NativeShellPresentation,
  next: NativeShellPresentation,
  message: NativeShellMessage,
  context: { authGate: boolean; currentPath: string | null },
): boolean => {
  if (context.authGate) return false
  if (message.type === 'theme') {
    if (message.chromeSource === 'page') return true
    if (previous.pageOwnsChrome) return false
    return context.currentPath !== null
  }
  if (message.type === 'bg') {
    return next.background !== previous.background
      && (next.pageOwnsChrome || context.currentPath !== null)
  }
  if (message.type === 'nessie:attention') {
    return next.pageOwnsChrome
      && TABS.some(({ key }) => next.attentionBadges[key] !== previous.attentionBadges[key])
  }
  if (message.type === 'nessie:creation-options') {
    return next.pageOwnsChrome && (next.creationOffersTicket !== previous.creationOffersTicket
      || next.creationOffersProject !== previous.creationOffersProject)
  }
  if (message.type === 'nessie:account') {
    return next.nativeAccount.focusModeEnabled !== previous.nativeAccount.focusModeEnabled
      && (next.pageOwnsChrome || context.currentPath !== null)
  }
  return false
}

export const reduceNativeShellPresentation = (
  current: NativeShellPresentation,
  message: NativeShellMessage,
): NativeShellPresentation => {
  if (message.type === 'nessie:project-shortcuts') return { ...current, projectShortcuts: parseProjectShortcuts(message.shortcuts) }
  if (message.type === 'bg') {
    const nextBackground = validBackground(message.color)
    return nextBackground && nextBackground !== current.background
      ? { ...current, background: nextBackground }
      : current
  }
  if (message.type === 'theme') {
    const accent = optionalText(message.accent) ?? current.accent
    const background = validBackground(message.background) ?? current.background
    const chatColors = message.chatColors
    const chromeSurface = optionalText(message.surface) ?? current.chromeSurface
    const focusModeEnabled = typeof message.focusModeEnabled === 'boolean'
      ? message.focusModeEnabled
      : current.nativeAccount.focusModeEnabled
    const inactive = optionalText(message.inactive) ?? current.inactive
    // Posted only while the list is mounted: a palette read without it keeps
    // the last list the sheet was drawn over.
    const listSurface = optionalText(message.listSurface) ?? current.listSurface
    const listText = optionalText(message.listText) ?? current.listText
    const listTextMuted = optionalText(message.listTextMuted) ?? current.listTextMuted
    const pageOwnsChrome = message.chromeSource === 'page'
    const phoneHeaderSurface = optionalText(message.headerSurface) ?? current.phoneHeaderSurface
    const phoneHeaderText = optionalText(message.headerText) ?? current.phoneHeaderText
    const phoneOnAccent = optionalText(message.onAccent) ?? current.phoneOnAccent
    const phoneText = optionalText(message.text) ?? current.phoneText
    const phoneTextMuted = optionalText(message.textMuted) ?? current.phoneTextMuted
    const statusBarStyle = statusBarStyleForScheme(message.scheme) ?? current.statusBarStyle
    const strongAccent = optionalText(message.accentStrong) ?? current.strongAccent
    if (
      accent === current.accent
      && background === current.background
      && sameRecord(chatColors, current.chatColors)
      && chromeSurface === current.chromeSurface
      && focusModeEnabled === current.nativeAccount.focusModeEnabled
      && inactive === current.inactive
      && listSurface === current.listSurface
      && listText === current.listText
      && listTextMuted === current.listTextMuted
      && pageOwnsChrome === current.pageOwnsChrome
      && phoneHeaderSurface === current.phoneHeaderSurface
      && phoneHeaderText === current.phoneHeaderText
      && phoneOnAccent === current.phoneOnAccent
      && phoneText === current.phoneText
      && phoneTextMuted === current.phoneTextMuted
      && statusBarStyle === current.statusBarStyle
      && strongAccent === current.strongAccent
    ) {
      return current
    }
    return {
      ...current,
      accent,
      background,
      chatColors,
      chromeSurface,
      inactive,
      listSurface,
      listText,
      listTextMuted,
      nativeAccount: focusModeEnabled === current.nativeAccount.focusModeEnabled
        ? current.nativeAccount
        : { ...current.nativeAccount, focusModeEnabled },
      pageOwnsChrome,
      phoneHeaderSurface,
      phoneHeaderText,
      phoneOnAccent,
      phoneText,
      phoneTextMuted,
      statusBarStyle,
      strongAccent,
    }
  }
  if (message.type === 'nessie:account') {
    return {
      ...current,
      nativeAccount: {
        userId: optionalText(message.userId),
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
      creationOffersProject: message.project !== false,
      creationSuspended: message.suspended === true,
      webDialogOpen: typeof message.dialog === 'boolean' ? message.dialog : null,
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
  if (message.type === 'nessie:team') {
    return {
      ...current,
      teamContextId: optionalText(message.teamContextId),
      teamAvatarUrl: optionalText(message.teamAvatarUrl),
      teamAvatarRevision: badgeCount(message.teamAvatarRevision),
      teamName: optionalText(message.name),
    }
  }
  return current
}

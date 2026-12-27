import type { CreationOffers } from '../lib/native-creation-menu'
import { parseProjectShortcuts, type ProjectShortcut } from '../lib/project-shortcuts'
import { statusBarStyleForScheme } from '../lib/status-bar'
import { parseRgb } from '../lib/native-colour'
import type { NativeShellMessage, ThemeMessage } from '../lib/native-shell-message'
import { familyTabs } from '../lib/navigation-tabs'
import { TABS, type TabKey } from '../lib/tabs'
import type { VariantChrome } from '../lib/variant-identity'
import type { FamilyPresentation } from '../../../admin/src/navigation/family-sections'

type NativeAccount = {
  userId?: string | null
  avatarUrl: string | null
  focusModeEnabled: boolean
  name: string | null
  presence: 'away' | 'offline' | 'online'
  statusEmoji: string | null
}

/** A badge count per tab section. */
export type AttentionBadges = Record<TabKey, number>

export type NativeShellPresentation = {
  projectShortcuts: ProjectShortcut[]
  accent: string
  attentionBadges: AttentionBadges
  background: string
  chatColors?: Record<string, string>
  chromeSurface: string
  /** What the creation sheet may offer. */
  creationOffers: CreationOffers
  inactive: string
  /** The navigation list the creation control floats over. Null until a theme names its colours. */
  listSurface: string | null
  listText: string | null
  listTextMuted: string | null
  nativeAccount: NativeAccount
  phoneHeaderSurface: string
  phoneHeaderText: string
  phoneOnAccent: string
  phoneText: string
  phoneTextMuted: string
  statusBarStyle: 'dark' | 'light'
  strongAccent: string
  /** A theme has set these colours. They start as the app's own, which belong to no team. */
  themed: boolean
  /** News this person has not read. The account menu shows it on its row. */
  unreadNews: number
  /** Alerts this person has not read, for the same menu. */
  unreadAlerts: number
  /** What billing reminds this person of in Alerts, as JSON (`AccessNotice`). Empty: nothing. */
  billingReminder: string
  /** Why access is held, as the same JSON, for the billing page a manager is allowed to open. Empty: it is not held. */
  billingHold: string
  /** Installation choice on Profile. Empty until read, or when this build does not count. */
  productCounts: '' | 'on' | 'off' | 'saving-on' | 'saving-off' | 'failed'
  /** The person's own text size, on top of the device's. Absent is the ordinary one. */
  textSize?: 'small' | 'medium' | 'large'
  teamContextId?: string | null
  teamAvatarUrl: string | null
  /** Grows when the person replaces their own picture here, whose address does not change. */
  accountPictureRevision: number
  /** Grows when the open team's picture is replaced here. */
  teamAvatarRevision: number
  teamName: string | null
  /** Nessie Family alone: how it is drawn for this person, and everybody's colour. Null in the work app. */
  family: FamilyLook | null
}

/** Whose screens these are, and the family's people with the colour each is drawn in everywhere. */
export type FamilyLook = {
  view: FamilyPresentation
  people: readonly { id: string; name: string; colour: string }[]
}

const zeroAttentionBadges = (): AttentionBadges =>
  Object.fromEntries(TABS.map((tab) => [tab.key, 0])) as AttentionBadges

export const DEFAULT_NATIVE_SHELL_PRESENTATION: NativeShellPresentation = {
  projectShortcuts: [],
  accent: '#7c3aed',
  attentionBadges: zeroAttentionBadges(),
  background: '#1a1d21',
  chromeSurface: '#222629',
  creationOffers: { agent: true, project: true, ticket: false, website: true },
  inactive: '#8a8f98',
  listSurface: null,
  listText: null,
  listTextMuted: null,
  nativeAccount: { avatarUrl: null, focusModeEnabled: false, name: null, presence: 'offline', statusEmoji: null },
  phoneHeaderSurface: '#2b2018',
  phoneHeaderText: '#fffdf8',
  phoneOnAccent: '#fffdf8',
  // Light, for the dark background above: this is what the sign-in pages are written in.
  phoneText: '#fffdf8',
  phoneTextMuted: '#b9b1a8',
  statusBarStyle: 'light',
  strongAccent: '#5b21b6',
  themed: false,
  teamAvatarUrl: null,
  accountPictureRevision: 0,
  teamAvatarRevision: 0,
  teamName: null,
  family: null,
  unreadNews: 0,
  unreadAlerts: 0,
  billingReminder: '',
  billingHold: '',
  productCounts: '',
}

/** The colours of an app variant until a theme sets them. */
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

// A section the core did not count reads as 0. A family's own tabs (`family-home`, `family-chat`) are kept when the
// message names them: only a family's session counts them, and the reset of a changed person or team drops them.
const attentionBadges = (source: Record<string, number>): AttentionBadges => {
  const work = TABS.map((tab) => [tab.key, badgeCount(source[tab.key])])
  const family = familyTabs.flatMap(({ key }) => key in source ? [[key, badgeCount(source[key])]] : [])
  return Object.fromEntries([...work, ...family]) as AttentionBadges
}

/**
 * What is kept for the first frame of the next cold start: colours, colour
 * scheme and focus mode only, never identity, routes or credentials.
 */
export const startupThemeSnapshot = (
  presentation: NativeShellPresentation,
): ThemeMessage => ({
  type: 'theme',
  accent: presentation.accent,
  accentStrong: presentation.strongAccent,
  background: presentation.background,
  chatColors: presentation.chatColors,
  focusModeEnabled: presentation.nativeAccount.focusModeEnabled,
  headerSurface: presentation.phoneHeaderSurface,
  headerText: presentation.phoneHeaderText,
  inactive: presentation.inactive,
  listSurface: presentation.listSurface ?? undefined,
  listText: presentation.listText ?? undefined,
  listTextMuted: presentation.listTextMuted ?? undefined,
  onAccent: presentation.phoneOnAccent,
  scheme: presentation.statusBarStyle === 'dark' ? 'light' : 'dark',
  surface: presentation.chromeSurface,
  text: presentation.phoneText,
  textMuted: presentation.phoneTextMuted,
})

export const reduceNativeShellPresentation = (
  current: NativeShellPresentation,
  message: NativeShellMessage,
): NativeShellPresentation => {
  if (message.type === 'nessie:project-shortcuts') {
    return { ...current, projectShortcuts: parseProjectShortcuts(message.shortcuts) }
  }
  if (message.type === 'nessie:attention') {
    return { ...current, attentionBadges: attentionBadges(message.badges ?? {}) }
  }
  if (message.type === 'nessie:creation-options') {
    return {
      ...current,
      creationOffers: {
        agent: message.agent !== false, project: message.project !== false, ticket: message.ticket === true,
        website: message.website !== false,
      },
    }
  }
  const accent = optionalText(message.accent) ?? current.accent
  const background = validBackground(message.background) ?? current.background
  const chatColors = message.chatColors
  const chromeSurface = optionalText(message.surface) ?? current.chromeSurface
  const focusModeEnabled = typeof message.focusModeEnabled === 'boolean'
    ? message.focusModeEnabled
    : current.nativeAccount.focusModeEnabled
  const inactive = optionalText(message.inactive) ?? current.inactive
  const listSurface = optionalText(message.listSurface) ?? current.listSurface
  const listText = optionalText(message.listText) ?? current.listText
  const listTextMuted = optionalText(message.listTextMuted) ?? current.listTextMuted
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
    && phoneHeaderSurface === current.phoneHeaderSurface
    && phoneHeaderText === current.phoneHeaderText
    && phoneOnAccent === current.phoneOnAccent
    && phoneText === current.phoneText
    && phoneTextMuted === current.phoneTextMuted
    && statusBarStyle === current.statusBarStyle
    && strongAccent === current.strongAccent
    && current.themed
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
    phoneHeaderSurface,
    phoneHeaderText,
    phoneOnAccent,
    phoneText,
    phoneTextMuted,
    statusBarStyle,
    strongAccent,
    themed: true,
  }
}

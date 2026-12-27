import type { NativeLocale } from '../i18n/native'
import type { NativeShellPresentation } from './native-shell-presentation'
import { nativeReadableForeground } from '../lib/native-readable-foreground'

/** The family design draws one person's screens differently from another's, and each person in one colour. */
const familyPalette = (family: NativeShellPresentation['family']): Record<string, string> => family ? {
  view: family.view,
  people: JSON.stringify(Object.fromEntries(family.people.map(({ name, colour }) => [name, colour]))),
} : {}

/** The colours, pictures and language every native chat surface draws with. */
export const nativeChatPalette = (theme: NativeShellPresentation, bottom: number, locale: NativeLocale) => {
  const list = theme.listSurface ?? theme.chromeSurface
  const content = theme.chatColors
  const surface = content?.surface || theme.background
  const text = nativeReadableForeground(surface, content?.text || theme.phoneText, theme.phoneHeaderText)
  const ink = nativeReadableForeground(list, theme.listText || theme.phoneText, theme.phoneHeaderText)
  return {
    ...content, surface, text,
    textMuted: nativeReadableForeground(surface, content?.textMuted || theme.phoneTextMuted, text),
    link: nativeReadableForeground(surface, content?.link || theme.strongAccent, text),
    list, ink, muted: nativeReadableForeground(list, theme.listTextMuted || theme.phoneTextMuted, ink),
    rail: theme.phoneHeaderSurface,
    railInk: nativeReadableForeground(theme.phoneHeaderSurface, theme.phoneHeaderText, theme.phoneText),
    accent: theme.accent, onAccent: nativeReadableForeground(theme.accent, theme.phoneOnAccent, ink),
    teamContextId: theme.teamContextId ?? '', photoUserId: theme.nativeAccount.userId ?? '',
    teamPhoto: theme.teamAvatarUrl ?? '', userPhoto: theme.nativeAccount.avatarUrl ?? '',
    userPhotoRevision: String(theme.accountPictureRevision),
    teamName: theme.teamName ?? '', userName: theme.nativeAccount.name ?? '',
    presence: theme.nativeAccount.presence, statusEmoji: theme.nativeAccount.statusEmoji ?? '',
    unreadNews: String(theme.unreadNews), unreadAlerts: String(theme.unreadAlerts),
    billingReminder: theme.billingReminder, billingHold: theme.billingHold,
    productCounts: theme.productCounts,
    focus: String(theme.nativeAccount.focusModeEnabled),
    clearance: String(bottom), language: locale, textSize: theme.textSize ?? 'medium',
    ...familyPalette(theme.family),
  }
}

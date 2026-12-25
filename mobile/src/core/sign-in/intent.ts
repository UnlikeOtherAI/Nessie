import { isSignInTheme, type SignInTheme } from '../../../../admin/src/lib/theme-storage'
import type { TeamIds } from '../links/classify'
import { fieldsOf, textOf } from '../navigation/read'

/** Why a person is in the system browser, and where they go when they are back. */
export type SignInIntent =
  /** Nobody is signed in. `team` is the one an invitation or a refused session named. */
  | { kind: 'sign-in'; team?: TeamIds; chooseAccount?: boolean }
  | { kind: 'add-account' }
  /** The signed-in person proves again who they are, for one exact team. */
  | { kind: 'team'; team: TeamIds; userId: string; address?: string }

/** What waits in secure storage while the browser is open. */
export type PendingSignIn = {
  providerId: string
  verifier: string
  /** The return address the code belongs to. */
  redirectUri: string
  /** What the provider's page wears. The exchange says the same, because the two are compared. */
  theme?: SignInTheme
  intent: SignInIntent
}

const ID = /^[^\s\\\u0000-\u001f\u007f]{1,256}$/

const teamOf = (value: unknown): TeamIds | null => {
  const { organizationId, teamId } = fieldsOf(value)
  return ID.test(textOf(organizationId)) && ID.test(textOf(teamId))
    ? { organizationId: textOf(organizationId), teamId: textOf(teamId) } : null
}

/** Only an address inside the app. Anything a browser could read as another site is dropped. */
const inApp = (value: string): boolean => /^\/(?!\/)[^\\\u0000-\u001f\u007f]{0,511}$/.test(value)

const intentOf = (value: unknown): SignInIntent | null => {
  const { kind, team: named, chooseAccount, userId, address } = fieldsOf(value)
  const team = teamOf(named)
  switch (kind) {
    case 'sign-in': return named !== undefined && !team ? null
      : { kind, ...(team ? { team } : {}), ...(chooseAccount === true ? { chooseAccount } : {}) }
    case 'add-account': return { kind }
    case 'team': {
      if (!team || !ID.test(textOf(userId))) return null
      const next = textOf(address)
      return { kind, team, userId: textOf(userId), ...(next && inApp(next) ? { address: next } : {}) }
    }
    default: return null
  }
}

export const isProviderId = (value: string): boolean => ID.test(value)

/** Null for a record this version of the app cannot read. Its sign-in then counts as expired. */
export const readPending = (record: string): PendingSignIn | null => {
  let value: unknown
  try { value = JSON.parse(record) } catch { return null }
  const { providerId, verifier, redirectUri, theme, intent: kept } = fieldsOf(value)
  const intent = intentOf(kept)
  if (theme !== undefined && !isSignInTheme(theme)) return null
  return intent && isProviderId(textOf(providerId)) && /^[A-Za-z0-9._~-]{43,128}$/.test(textOf(verifier))
    && textOf(redirectUri)
    ? { providerId: textOf(providerId), verifier: textOf(verifier), redirectUri: textOf(redirectUri),
      ...(theme ? { theme } : {}), intent } : null
}

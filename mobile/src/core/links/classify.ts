import { parseNativeHostedLink } from '@nessie/schemas/native-hosted-link'
import { internalAdminPath, isAdminDocumentUrl } from '../../lib/admin-url'
import { isNativeAuthCallbackUrl } from '../../lib/external-auth-result'
import { pathnameOf, queryOf } from '../navigation/address'

export type LinkConfig = {
  app: 'nessie' | 'family'
  adminUrl: string
  /** Where the system browser returns a sign-in (`AUTH_CALLBACK_URL`). */
  authCallbackUrl: string
  /** Where it returns an account consent (`nativeConsentCallbackUrl`). */
  consentCallbackUrl: string
}

export type Link =
  | { kind: 'open'; address: string }
  /** An address of one team on its own host. Its team has to be the open one first. */
  | { kind: 'team'; host: string; team: string; address: string }
  /** An address of a team this person has, by the team's id. */
  | { kind: 'own-team'; teamId: string; address: string }
  | { kind: 'sign-in'; callbackUrl: string }
  | { kind: 'consent'; callbackUrl: string }
  | { kind: 'outside'; url: string }
  | { kind: 'refused' }

const REFUSED: Link = { kind: 'refused' }

/** The router path of a document address: the family app's folder (`/app`) is not part of it. */
const addressIn = (url: URL, adminUrl: string): string => {
  const folder = new URL(adminUrl).pathname.replace(/\/+$/, '')
  const inside = folder && (url.pathname === folder || url.pathname.startsWith(`${folder}/`))
  return `${(inside ? url.pathname.slice(folder.length) : url.pathname) || '/'}${url.search}${url.hash}`
}

/**
 * What a tap on a live progress (`LiveProgress.swift`, `LiveProgressNotification.kt`) or on a Home Screen widget
 * (`HomeWidgetScene.swift`, `HomeWidgetViews.kt`) opens, on this app's own scheme. It names a page of the app and
 * nothing else, because any program may hand over such an address. A widget also says which of the person's teams it
 * is of.
 */
const ownSchemeLink = (value: string, { consentCallbackUrl }: LinkConfig): Link | null => {
  const [scheme] = consentCallbackUrl.split(':', 1)
  const widget = value.startsWith(`${scheme}://home-widget?`)
  if (!widget && !value.startsWith(`${scheme}://live-progress?`)) return null
  const query = new URLSearchParams(queryOf(value))
  const address = internalAdminPath(query.get('path'))
  if (!address) return null
  const teamId = widget ? query.get('team') : null
  return teamId ? { kind: 'own-team', teamId, address } : { kind: 'open', address }
}

/**
 * What a link the system handed to the app means. A link to this app's own
 * site always opens in the app, where an unknown address says so; only a link
 * to somewhere else goes to the system browser.
 */
export const classifyLink = (value: string, config: LinkConfig): Link => {
  if (isNativeAuthCallbackUrl(value, config.authCallbackUrl)) return { kind: 'sign-in', callbackUrl: value }
  if (isNativeAuthCallbackUrl(value, config.consentCallbackUrl)) return { kind: 'consent', callbackUrl: value }
  const hosted = parseNativeHostedLink(value, config.app)
  if (hosted) {
    return 'host' in hosted ? { kind: 'team', host: hosted.host, team: hosted.team, address: hosted.path }
      : { kind: 'open', address: hosted.path }
  }
  // The parser refuses more than unknown sections: a control character or a password in a link is no link.
  if (value.length > 4096 || /[\\\u0000-\u001f\u007f]/.test(value)) return REFUSED
  const own = ownSchemeLink(value, config)
  if (own) return own
  let url: URL
  try { url = new URL(value) } catch { return REFUSED }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return REFUSED
  return isAdminDocumentUrl(value, config.adminUrl) ? { kind: 'open', address: addressIn(url, config.adminUrl) }
    : { kind: 'outside', url: url.href }
}

export type TeamIds = { organizationId: string; teamId: string }

/**
 * The team a program's sign-in request was made for (`admin/src/lib/program-approval-team.ts`). Null for one
 * that names it only in part, which must not be answered in whichever team happens to be open. Undefined for
 * every other address.
 */
export const approvalTeam = (address: string): TeamIds | null | undefined => {
  if (!/^\/(?:settings|admin(?:\/personal)?)\/security$/.test(pathnameOf(address))) return undefined
  const query = new URLSearchParams(queryOf(address))
  if (!query.has('approvalOrg') && !query.has('approvalTeam')) return undefined
  const [organizationId, teamId] = [query.get('approvalOrg'), query.get('approvalTeam')]
  return query.get('authorize') && organizationId && teamId ? { organizationId, teamId } : null
}

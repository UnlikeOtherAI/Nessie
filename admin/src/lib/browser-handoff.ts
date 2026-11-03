import type { SessionPayload } from '@nessie/client-core'

import type { TenantTeam } from './tenant-host'
import { parseTenantReturn, readTenantReturn } from './tenant-return'
import { isNativeShell } from './tenant-navigation'
import { readTenantHandoff } from './tenant-session-handoff'

/**
 * What the session routes add when the server already verified where the
 * browser goes next (docs/standards/team-hosts.md, "Handing a session to a
 * team address"). Both fields are optional: a server that does not send them
 * leaves every caller on its existing switch and handoff path.
 */
export type BrowserHandoffPayload = SessionPayload & {
  tenantHandoff?: { url: string }
  tenantTeam?: TenantTeam
}

/**
 * The validated tenant address a browser sign-in should be handed to, if any.
 * A native shell never follows one (lib/tenant-navigation.ts), so it asks for
 * none.
 */
export const browserHandoffTarget = (): string | null =>
  isNativeShell() ? null : parseTenantReturn(readTenantReturn(), window.location.origin)?.href ?? null

/**
 * The address to load, when the payload carries a ready handoff the browser
 * may follow: a well-formed `https:` URL with the handoff fragment, on the
 * origin that was asked for when one was. Anything else is ignored and the
 * caller keeps its existing path; it never navigates to an unexpected place.
 */
export const readTenantHandoffUrl = (
  payload: BrowserHandoffPayload | void | null | undefined,
  expectedOrigin?: string,
): string | null => {
  const href = payload?.tenantHandoff?.url
  if (typeof href !== 'string' || isNativeShell()) return null
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  if (expectedOrigin && url.origin !== expectedOrigin) return null
  return readTenantHandoff(url.href) ? url.href : null
}

/**
 * Where a switch's verified handoff sends the document. On this same origin
 * the stored bearer already applies, so the proof is left off rather than
 * redeemed for nothing.
 */
export const tenantHandoffNavigation = (href: string): string => {
  const target = new URL(href)
  const clean = readTenantHandoff(target.href)
  return target.origin === window.location.origin && clean ? new URL(clean.cleanPath, target.origin).href : target.href
}

/**
 * The redeemed proof's team, when the server named one; it answers the
 * destination's own team read before the gate asks.
 */
export const readRedeemedTenantTeam = (payload: BrowserHandoffPayload): TenantTeam | null => {
  const team = payload.tenantTeam
  return team && typeof team.externalOrgId === 'string' && typeof team.externalTeamId === 'string'
    ? { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
    : null
}

import { DEFAULT_TEAM_INTERFACE, type TeamInterface } from '@nessie/schemas'

import { familyNativeSignInRedirectUrl, familySignInRedirectUrl, readFamilyOrigin } from './family-origin.js'

/**
 * Two apps, one sign-in (docs/standards/team-hosts.md, "Two apps, one
 * sign-in"). Where a deployment gives families an address
 * (`NESSIE_FAMILY_ORIGIN`), Nessie Family (that address, and the Nessie
 * Family native app, which loads it) and Nessie for work (every other
 * address) share the sign-in service's identity and nothing a person can
 * see: a session belongs to one app, sees only teams of its interface, and is
 * not signed in at the other app's address. Without a family address there is
 * one app and every team is in it, exactly as before.
 *
 * Every decision here is an exact comparison of something the server itself
 * knows: the registered redirect a sign-in finished on, or the Origin a
 * browser stamped on its request. Nothing a page can write chooses an app.
 */

/** Whether this deployment keeps two apps apart: only when families have an address. */
export const appsArePartitioned = (): boolean => readFamilyOrigin() !== undefined

/**
 * The app of a sign-in that finishes on this redirect: the family address's
 * registered sign-in (`<family origin>/app/login`) or the Nessie Family app's
 * callback, compared exactly, is the family's; every other address is work.
 */
export const appOfSignInRedirect = (redirectUri: string): TeamInterface => {
  const family = [familySignInRedirectUrl(), familyNativeSignInRedirectUrl()]
  return family.some((url) => url !== null && url === redirectUri) ? 'family' : DEFAULT_TEAM_INTERFACE
}

/**
 * The app a browser request comes from, read from its `Origin` (which a page
 * cannot set): the family origin, compared exactly, is the family's, any other
 * origin is work, so `evil-family.nessie.works` is work. `null` when the
 * request names no origin (not a browser: the CLI, the desktop shell's own
 * calls, curl) or this deployment keeps no two apps.
 */
export const appOfOrigin = (origin: string | string[] | undefined): TeamInterface | null => {
  const family = readFamilyOrigin()
  const value = Array.isArray(origin) ? origin[0] : origin
  if (!family || !value) return null
  return value.trim().toLowerCase().replace(/\/$/, '') === family ? 'family' : DEFAULT_TEAM_INTERFACE
}

export const appOfRequest = (request: { headers: { origin?: string | string[] } }): TeamInterface | null =>
  appOfOrigin(request.headers.origin)

/**
 * The app a sign-in made by a request itself (a password, the owner
 * bootstrap, the local dev login) belongs to: the address it came from; a
 * request naming none is work.
 */
export const appOfLocalSignIn = (request: { headers: { origin?: string | string[] } }): TeamInterface =>
  appOfRequest(request) ?? DEFAULT_TEAM_INTERFACE

/** A session's app, from its token; a token from before apps (no claim) is work. */
export const appOfClaims = (claims: { app?: TeamInterface }): TeamInterface => claims.app ?? DEFAULT_TEAM_INTERFACE

/** Whether a session of this app is signed in at the address a request comes from. */
export const sessionSignedInHere = (
  sessionApp: TeamInterface,
  request: { headers: { origin?: string | string[] } },
): boolean => {
  const here = appOfRequest(request)
  return here === null || here === sessionApp
}

/** Whether a team of this interface is in a session's app; without two apps, every team is. */
export const teamInApp = (teamInterface: TeamInterface, sessionApp: TeamInterface): boolean =>
  !appsArePartitioned() || teamInterface === sessionApp

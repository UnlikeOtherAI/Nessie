import {
  requestUoaOrganization,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
  sanitizeUoaAuthorityFailure,
  type UoaAuthorityFailure,
  type PinnedFetch,
  type ResolveHost,
  type UoaOrgMeRequestScope,
  type UoaAssuranceResolver,
} from '@nessie/runtime'

import { isUoaConfigured, loadUoaSettings, type UoaSettings } from './uoa-settings.js'

/** The upstream could not be consulted, or answered with something unusable. */
export class UoaRosterUnavailableError extends Error {
  readonly authorityFailure?: UoaAuthorityFailure
  constructor(message: string, failure?: UoaAuthorityFailure) {
    super(message)
    this.name = 'UoaRosterUnavailableError'
    this.authorityFailure = sanitizeUoaAuthorityFailure(failure)
  }
}

/** UOA refused the request (4xx). The caller's problem, not an outage. */
export class UoaRosterRejectedError extends Error {
  readonly authorityFailure: UoaAuthorityFailure
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly upstreamCode?: string,
  ) {
    super(message)
    this.name = 'UoaRosterRejectedError'
    this.authorityFailure = sanitizeUoaAuthorityFailure({ kind: 'http', statusCode,
      publicCode: upstreamCode })!
  }
}

export type UoaRosterDeps = {
  assuranceResolver?: UoaAssuranceResolver
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
  uoaReadScope?: UoaOrgMeRequestScope
  /**
   * A short-lived product-signed assertion of the current UOA user. The
   * credential is intentionally distinct from UOA's own access token: UOA
   * verifies it against this product's JWKS and re-resolves live membership.
   */
  subjectAssertion?: string
}

/** The UOA org + team ids behind a Nessie team. Both are needed for `/org/*`. */
export type UoaRosterTeam = {
  externalOrgId: string
  externalTeamId: string
}

/** Configured UOA settings, or null when this deployment cannot call UOA at all. */
export const rosterSettings = (): UoaSettings | null => {
  if (!isUoaConfigured()) return null
  const settings = loadUoaSettings()
  return settings.clientSecret ? settings : null
}

export const orgPath = (team: Pick<UoaRosterTeam, 'externalOrgId'>): string =>
  `/org/organisations/${encodeURIComponent(team.externalOrgId)}`

export const teamPath = (team: UoaRosterTeam): string =>
  `${orgPath(team)}/teams/${encodeURIComponent(team.externalTeamId)}`

/** Restate a runtime `/org/*` failure in the roster's own error vocabulary. */
export const toRosterError = (error: unknown): unknown => {
  if (error instanceof UoaOrgRequestRejectedError) {
    return new UoaRosterRejectedError(error.message, error.statusCode, error.upstreamCode)
  }
  if (error instanceof UoaOrgRequestUnavailableError) {
    return new UoaRosterUnavailableError(error.message, error.authorityFailure)
  }
  return error
}

/**
 * One `/org/*` call. The domain hash authenticates Nessie; a caller that has a
 * live UOA session also supplies its short-lived subject assertion so UOA can
 * authorize that person rather than treating Nessie as a tenant-wide backend.
 */
export const rosterRequest = async (
  settings: UoaSettings,
  path: string,
  init: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown; query?: Record<string, string> },
  deps: UoaRosterDeps,
): Promise<unknown> => {
  try {
    return await requestUoaOrganization({
      authBaseUrl: settings.baseUrl,
      clientSecret: settings.clientSecret,
      configUrl: settings.configUrl,
      sourceDomain: settings.domain,
    }, path, init, deps)
  } catch (error) {
    throw toRosterError(error)
  }
}

/**
 * Where UOA sends the invitee once its hosted acceptance page is finished.
 *
 * UOA validates `redirectUrl` byte-exactly against the `redirect_urls` array in
 * the config JWT, so this must be the *same* value the login flow registers —
 * hence `UOA_REDIRECT_URL` rather than a second env var that could drift out of
 * step with it and have every invitation rejected. Without it the invitee is
 * left on "You can close this window" with no way back into the product
 * (2026-09-13 invitation e2e run, F5).
 */
export const invitationRedirectUrl = (settings: UoaSettings): string =>
  settings.redirectUrl

export const requireSettings = (): UoaSettings => {
  const settings = rosterSettings()
  if (!settings) {
    throw new UoaRosterUnavailableError('[uoa] this deployment has no UnlikeOtherAI credentials')
  }
  return settings
}

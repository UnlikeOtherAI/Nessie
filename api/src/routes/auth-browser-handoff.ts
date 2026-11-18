import type { FastifyRequest } from 'fastify'

import type { SessionTokenClaims } from '../auth/session.js'
import { readAccountSlot } from '../lib/refresh-cookie.js'
import type { BrowserSessionBinding } from '../services/browser-session-proof.js'
import { issueBrowserHandoffFor, issueTeamAddressHandoff,
  type BrowserHandoffDeps } from '../services/browser-handoff.js'
import type { HandoffTeam } from '../services/tenant-session-handoff.js'
import { isTeamSignInAddress, isUoaConfigured, loadUoaSettings } from '../services/uoa-auth.js'
import type { RouteDeps } from './types.js'

type HandoffRouteDeps = Pick<RouteDeps, 'allowedCorsOrigins' | 'authSecret' | 'config' | 'prisma'
  | 'teamHostBaseDomain' | 'uoaAssuranceResolver'>

export const browserHandoffDepsOf = (deps: HandoffRouteDeps): BrowserHandoffDeps => ({
  allowedCorsOrigins: deps.allowedCorsOrigins, authSecret: deps.authSecret, mode: deps.config.mode,
  prisma: deps.prisma, teamHostBaseDomain: deps.teamHostBaseDomain,
  rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
  directoryDeps: { assuranceResolver: deps.uoaAssuranceResolver },
})

type TeamArrival = { tenantTeam?: { externalOrgId: string; externalTeamId: string }; tenantTeamPath?: string }

/**
 * A code that arrived on a team's own address was issued for that team: UOA
 * fills the address from the team the sign-in resolved and refuses the
 * exchange for any other address. The session is therefore on the team this
 * address names, and saying so answers the address's team read before the
 * browser asks (docs/standards/team-hosts.md).
 */
const teamArrival = (redirectUri: string | undefined, claims: SessionTokenClaims): TeamArrival => {
  if (!redirectUri || claims.providerType !== 'uoa' || !claims.uoaIdentity || !isUoaConfigured()
    || !isTeamSignInAddress(loadUoaSettings(), redirectUri)) return {}
  return {
    tenantTeam: { externalOrgId: claims.uoaIdentity.organizationId, externalTeamId: claims.uoaIdentity.teamId },
    tenantTeamPath: `/${new URL(redirectUri).pathname.split('/')[1]}`,
  }
}

/**
 * `tenantHandoff` for a UOA code exchange that said where its browser goes:
 * the address it named (`browserHandoff.targetUrl`), or the address of the
 * team the exchange signed it into (`activeTeamHandoff`). For the second the
 * exchange itself is UOA's proof that the team is held, exactly as a completed
 * team switch is. The sign-in is already committed (its cookie is set) when
 * this runs, so an unexpected failure is logged and the field left out — the
 * client then takes its existing path — rather than turning a completed
 * sign-in into a refusal.
 *
 * An exchange that arrived on a team's address needs no handoff: it answers
 * that team instead (`teamArrival`).
 */
export const answerLoginHandoff = async (
  request: FastifyRequest,
  deps: HandoffRouteDeps,
  input: {
    browserHandoff?: { targetUrl: string }
    activeTeamHandoff?: true
    claims: SessionTokenClaims
    familyId: string
    /** The address the code arrived on. */
    redirectUri?: string
    sessionId: string
  },
): Promise<{ tenantHandoff?: { url: string } } & TeamArrival> => {
  const { browserHandoff, claims } = input
  const arrival = teamArrival(input.redirectUri, claims)
  if (arrival.tenantTeam) return arrival
  if ((!browserHandoff && !input.activeTeamHandoff) || claims.providerType !== 'uoa' || !claims.uoaIdentity) return {}
  const session = { accountSlot: readAccountSlot(request), familyId: input.familyId, sessionId: input.sessionId,
    tokenVersion: claims.tv ?? 0, userId: claims.sub }
  try {
    const tenantHandoff = browserHandoff
      ? await issueBrowserHandoffFor({
          session,
          actor: { identity: claims.uoaIdentity, organizationId: claims.org, userId: claims.sub, app: claims.app },
          targetUrl: browserHandoff.targetUrl,
        }, browserHandoffDepsOf(deps))
      : await issueTeamAddressHandoff({
          session, app: claims.app,
          team: { externalOrgId: claims.uoaIdentity.organizationId, externalTeamId: claims.uoaIdentity.teamId },
        }, browserHandoffDepsOf(deps))
    return tenantHandoff ? { tenantHandoff } : {}
  } catch (error) {
    request.log.error({ err: error }, 'login_browser_handoff_failed')
    return {}
  }
}

/** The same rule for a committed UOA team switch that asked for its address. */
export const teamSwitchHandoff = (
  request: FastifyRequest, deps: HandoffRouteDeps, team: HandoffTeam,
) => async (session: BrowserSessionBinding): Promise<{ url: string } | null> => {
  try {
    return await issueTeamAddressHandoff({ session, team, app: request.sessionApp ?? undefined },
      browserHandoffDepsOf(deps))
  } catch (error) {
    request.log.error({ err: error }, 'team_switch_browser_handoff_failed')
    return null
  }
}

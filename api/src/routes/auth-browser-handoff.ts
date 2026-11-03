import type { FastifyRequest } from 'fastify'

import type { SessionTokenClaims } from '../auth/session.js'
import { readAccountSlot } from '../lib/refresh-cookie.js'
import type { BrowserSessionBinding } from '../services/browser-session-proof.js'
import { issueBrowserHandoffFor, issueTeamAddressHandoff,
  type BrowserHandoffDeps } from '../services/browser-handoff.js'
import type { HandoffTeam } from '../services/tenant-session-handoff.js'
import type { RouteDeps } from './types.js'

type HandoffRouteDeps = Pick<RouteDeps, 'allowedCorsOrigins' | 'authSecret' | 'config' | 'prisma'
  | 'teamHostBaseDomain' | 'uoaAssuranceResolver'>

export const browserHandoffDepsOf = (deps: HandoffRouteDeps): BrowserHandoffDeps => ({
  allowedCorsOrigins: deps.allowedCorsOrigins, authSecret: deps.authSecret, mode: deps.config.mode,
  prisma: deps.prisma, teamHostBaseDomain: deps.teamHostBaseDomain,
  rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
  directoryDeps: { assuranceResolver: deps.uoaAssuranceResolver },
})

/**
 * `tenantHandoff` for a UOA code exchange that named its destination. The
 * sign-in is already committed (its cookie is set) when this runs, so an
 * unexpected failure is logged and the field left out — the client then takes
 * its existing path — rather than turning a completed sign-in into a refusal.
 */
export const answerLoginHandoff = async (
  request: FastifyRequest,
  deps: HandoffRouteDeps,
  input: { browserHandoff?: { targetUrl: string }; claims: SessionTokenClaims; familyId: string; sessionId: string },
): Promise<{ tenantHandoff?: { url: string } }> => {
  const { browserHandoff, claims } = input
  if (!browserHandoff || claims.providerType !== 'uoa' || !claims.uoaIdentity) return {}
  try {
    const tenantHandoff = await issueBrowserHandoffFor({
      session: { accountSlot: readAccountSlot(request), familyId: input.familyId, sessionId: input.sessionId,
        tokenVersion: claims.tv ?? 0, userId: claims.sub },
      actor: { identity: claims.uoaIdentity, organizationId: claims.org, userId: claims.sub },
      targetUrl: browserHandoff.targetUrl,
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
    return await issueTeamAddressHandoff({ session, team }, browserHandoffDepsOf(deps))
  } catch (error) {
    request.log.error({ err: error }, 'team_switch_browser_handoff_failed')
    return null
  }
}

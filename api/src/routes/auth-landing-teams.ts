import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { LandingTeamsResponseSchema } from '@nessie/schemas'

import { createApiResponse, sendApiError } from '../lib/api.js'
import { readPresentedRefreshCookies } from '../lib/refresh-cookie.js'
import { readLandingTeams, type LandingTeamsDeps } from '../services/landing-teams.js'
import {
  resolveUoaTeamAddress,
  UoaRosterUnavailableError,
} from '../services/uoa-org-roster.js'
import { interfaceAppUrlOfTeam } from '../services/team-app-address.js'
import { appOfRequest } from '../lib/app-interface.js'

export const LANDING_TEAMS_PATH = '/api/auth/landing-teams'

export type LandingTeamsRouteDeps = {
  authSecret: string
  prisma: PrismaClient
  uoaAssuranceResolver?: UoaAssuranceResolver
  /** `NESSIE_LANDING_ORIGIN`: the exact origins this route answers. */
  landingOrigins: ReadonlySet<string>
  teamHostBaseDomain: string | undefined
  adminOrigin: string | null
  /** Test seam; production resolves through UOA exactly as `/api/hosts/address` does. */
  resolveTeamAddress?: LandingTeamsDeps['resolveTeamAddress']
  uoaDirectoryRefreshDeps?: LandingTeamsDeps['uoaDirectoryRefreshDeps']
}

const resolveTeamAddressOrNull: LandingTeamsDeps['resolveTeamAddress'] = async (teamId) => {
  try {
    return await resolveUoaTeamAddress({ teamId })
  } catch (error) {
    if (error instanceof UoaRosterUnavailableError) return null
    throw error
  }
}

/**
 * The public landing's "Your teams" read (docs/standards/team-hosts.md,
 * "The landing lists the teams you are signed into").
 *
 * It lives under `/api/auth` because that is the refresh cookie's path, and it
 * answers with its own CORS headers for the landing's own origins. The landing is
 * deliberately not in the API-wide allowlist: admitting it there would let
 * that page call every credentialed route, when it needs this one answer.
 * `@fastify/cors` sets nothing for an origin it refuses, so the headers here
 * are the only ones such a response carries.
 *
 * Signed out is `200 { teams: [] }`, not a 401, so the landing's console stays
 * quiet for the anonymous visitors who are almost all of its traffic.
 */
export const registerAuthLandingTeamsRoute = (
  app: FastifyInstance,
  deps: LandingTeamsRouteDeps,
): void => {
  app.get(LANDING_TEAMS_PATH, { config: { public: true } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('Vary', 'Origin, Cookie')

    // Exact match against the configured list; the grant names only the one
    // origin that asked — never `*`, never the list.
    const origin = request.headers.origin
    if (!origin || !deps.landingOrigins.has(origin)) {
      sendApiError(reply, 403, 'ORIGIN_NOT_ALLOWED', 'This read is only for the public landing page.')
      return reply
    }
    reply.header('Access-Control-Allow-Origin', origin)
    reply.header('Access-Control-Allow-Credentials', 'true')

    // Every sign-in this browser holds, not only the original cookie: someone
    // signed into a personal and a work account has both accounts' teams.
    const cookies = readPresentedRefreshCookies(request)
    const teams = cookies.length > 0
      ? await readLandingTeams(deps.prisma, cookies, {
          authSecret: deps.authSecret,
          adminOrigin: deps.adminOrigin,
          teamHostBaseDomain: deps.teamHostBaseDomain,
          resolveTeamAddress: deps.resolveTeamAddress ?? resolveTeamAddressOrNull,
          resolveInterfaceAppUrl: (teamId) => interfaceAppUrlOfTeam(deps.prisma, teamId),
          uoaDirectoryRefreshDeps: { assuranceResolver: deps.uoaAssuranceResolver, ...deps.uoaDirectoryRefreshDeps },
          here: appOfRequest(request),
        })
      : []
    return createApiResponse(LandingTeamsResponseSchema.parse({ teams }))
  })
}

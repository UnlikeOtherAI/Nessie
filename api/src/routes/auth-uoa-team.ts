import type { FastifyInstance } from 'fastify'
import { TeamScopeError } from '@nessie/db'
import { TeamAdmissionError } from '@nessie/runtime'

import { UoaTeamSwitchRequestSchema } from '../contracts/auth.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readRefreshCookie, setRefreshCookie } from '../lib/refresh-cookie.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { establishOriginalUoaTeamSwitch } from '../services/original-uoa-team-switch.js'
import { createSessionTeamAdmission } from '../services/session-team-admission.js'
import { UoaSessionRefreshError } from '../services/uoa-session.js'
import { guardAuthAccount, guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

/** This lifecycle route independently admits both original credentials before its fixed handoff. */
export const registerAuthUoaTeamRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  const { authSecret, config, prisma, rateLimiter } = deps
  app.post('/api/auth/uoa/team', { config: { public: true } }, async (request, reply) => {
    const origin = request.headers.origin
    if (origin && !isOriginAllowed({ allowedOrigins: deps.allowedCorsOrigins, mode: config.mode,
      origin, teamHostBaseDomain: deps.teamHostBaseDomain })) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return reply
    }
    const target = parseInput(UoaTeamSwitchRequestSchema, request.body, reply)
    if (!target) return reply
    const bearer = deps.getAuthorizationToken(request)
    const rawCookie = readRefreshCookie(request)
    if (!bearer || !rawCookie) {
      sendApiError(reply, 401, 'TEAM_SWITCH_REAUTH_REQUIRED', 'Sign in again before switching UnlikeOtherAI teams.')
      return reply
    }
    if (!(await guardAuthRequest(rateLimiter, rateLimitFor(config, 'refreshIp'), request, reply))) return reply
    try {
      const original = await createSessionTeamAdmission(authSecret, deps.authAdmissionDependencies)(bearer)
      if (!(await guardAuthAccount(rateLimiter, rateLimitFor(config, 'refreshAccount'),
        original.authority.scope.principalId, reply))) return reply
      const result = await establishOriginalUoaTeamSwitch({ authSecret, config, prisma,
        encryption: deps.encryptionKeyRing, bearer, rawCookie, target, deps: deps.authAdmissionDependencies,
        onBootstrapError: (error) => request.log.error({ err: error }, 'Original target Team bootstrap failed') })
      setRefreshCookie(reply, result.cookie.rawToken, config,
        Math.max(1, Math.floor((result.cookie.expiresAt.getTime() - Date.now()) / 1000)))
      return createApiResponse({ token: result.token, me: result.me })
    } catch (error) {
      if (error instanceof UoaSessionRefreshError && error.safeTeamSwitchFailure
        && ['INTERACTION_REQUIRED', 'TEAM_NOT_AVAILABLE', 'TEAM_SWITCH_CONFLICT'].includes(error.upstreamCode ?? '')) {
        sendApiError(reply, error.upstreamCode === 'TEAM_SWITCH_CONFLICT' ? 409 : 403, error.upstreamCode!,
          error.upstreamCode === 'INTERACTION_REQUIRED' ? 'Sign in again to access the requested UnlikeOtherAI team.'
            : error.upstreamCode === 'TEAM_NOT_AVAILABLE' ? 'That UnlikeOtherAI team is not available for Nessie.'
              : 'The team switch conflicted with another session rotation. Try again.')
        return reply
      }
      const denied = (error instanceof UoaSessionRefreshError && error.definitive)
        || (error instanceof TeamAdmissionError && error.code === 'AUTHORITY_REVOKED')
        || (error instanceof TeamScopeError && !(error instanceof TeamAdmissionError))
        || (error && typeof error === 'object' && 'code' in error && error.code === '42501')
      sendApiError(reply, denied ? 401 : 503, denied ? 'TEAM_SWITCH_REAUTH_REQUIRED' : 'TEAM_SWITCH_UNAVAILABLE',
        denied ? 'Sign in again before switching UnlikeOtherAI teams.'
          : 'UnlikeOtherAI team switching is temporarily unavailable. Try again.')
      return reply
    }
  })
}

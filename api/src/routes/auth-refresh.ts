import type { FastifyInstance } from 'fastify'
import { TeamAdmissionError } from '@nessie/runtime'
import { z } from 'zod'

import { createApiResponse, sendApiError } from '../lib/api.js'
import { readRefreshCookie, setRefreshCookie } from '../lib/refresh-cookie.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { OriginalSessionRefreshError, refreshOriginalSession } from '../services/original-session-refresh.js'
import { createRefreshCookieTeamAdmission } from '../services/refresh-cookie-team-admission.js'
import { guardAuthAccount, guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

const RefreshLocaleSchema = z.object({
  locale: z.enum(['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']).optional(),
}).strict()

export const registerAuthRefreshRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  const { authSecret, config, prisma, rateLimiter } = deps
  const admit = createRefreshCookieTeamAdmission(authSecret, deps.authAdmissionDependencies)
  app.post('/api/auth/refresh', { config: { public: true } }, async (request, reply) => {
    const locale = RefreshLocaleSchema.safeParse(request.body ?? {})
    if (!locale.success) {
      sendApiError(reply, 400, 'INVALID_LOCALE', 'Choose a supported language.')
      return reply
    }
    const origin = request.headers.origin
    if (origin && !isOriginAllowed({ allowedOrigins: deps.allowedCorsOrigins, mode: config.mode,
      origin, teamHostBaseDomain: deps.teamHostBaseDomain })) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return reply
    }
    const rawToken = readRefreshCookie(request)
    if (!rawToken) {
      sendApiError(reply, 401, 'NO_REFRESH_TOKEN', 'No refresh token')
      return reply
    }
    if (!(await guardAuthRequest(rateLimiter, rateLimitFor(config, 'refreshIp'), request, reply))) return reply
    try {
      const admission = await admit(rawToken)
      if (!(await guardAuthAccount(rateLimiter, rateLimitFor(config, 'refreshAccount'),
        admission.authority.scope.principalId, reply))) return reply
      const result = await refreshOriginalSession({ admission, authSecret, config, prisma, locale: locale.data.locale,
        deps: deps.authAdmissionDependencies })
      setRefreshCookie(reply, result.cookie.rawToken, config,
        Math.max(1, Math.floor((result.cookie.expiresAt.getTime() - Date.now()) / 1000)))
      return createApiResponse({ token: result.token, me: result.me,
        ...(result.localeWriteFailed ? { localeWriteFailed: true } : {}) })
    } catch (error) {
      const rejected = (error instanceof TeamAdmissionError && error.code === 'AUTHORITY_REVOKED')
        || (error instanceof OriginalSessionRefreshError && error.code === 'REFRESH_REAUTH_REQUIRED')
      sendApiError(reply, rejected ? 401 : 503, rejected ? 'REFRESH_REAUTH_REQUIRED' : 'SSO_REFRESH_UNAVAILABLE',
        rejected ? 'Sign in again to renew this session.' : 'Session renewal is temporarily unavailable. Try again.')
      return reply
    }
  })
}

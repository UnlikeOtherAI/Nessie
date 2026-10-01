import type { FastifyInstance } from 'fastify'

import { LoginRequestSchema } from '../contracts/auth.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readRefreshCookie, setRefreshCookie } from '../lib/refresh-cookie.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { LOCAL_AUTH_PROVIDER_ID, localPasswordAuthEnabled, resolveConfiguredAuthProvider } from '../services/auth.js'
import { parseSessionClientType, SESSION_CLIENT_HEADER } from '../services/session-client.js'
import { establishUoaCodeSession } from '../services/uoa-code-session.js'
import { establishOriginalUoaTeamSwitch } from '../services/original-uoa-team-switch.js'
import { createSessionTeamAdmission } from '../services/session-team-admission.js'
import { guardAuthAccount, guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import { rejectTeamRecovery } from './auth-login-recovery.js'
import type { IssueRefreshCookie } from './auth-shared.js'
import type { RouteDeps } from './types.js'

export const registerAuthLoginRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
  issueRefreshCookie: IssueRefreshCookie,
): void => {
  const { authSecret, config, prisma, rateLimiter } = deps
  app.post('/api/auth/session', { config: { public: true } }, async (request, reply) => {
    const origin = request.headers.origin
    if (origin && !isOriginAllowed({ allowedOrigins: deps.allowedCorsOrigins, mode: config.mode,
      origin, teamHostBaseDomain: deps.teamHostBaseDomain })) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return reply
    }
    const body = parseInput(LoginRequestSchema, request.body, reply)
    if (!body) return reply
    const recoveryBearer = body.expectedTeam ? deps.getAuthorizationToken(request) : null
    const recoveryCookie = body.expectedTeam ? readRefreshCookie(request) : null
    if (body.expectedTeam && (!recoveryBearer || !recoveryCookie || !body.providerId
      || body.providerId === LOCAL_AUTH_PROVIDER_ID || !body.code || !body.codeVerifier || !body.redirectUri)) {
      rejectTeamRecovery(reply)
      return reply
    }
    if (!(await guardAuthRequest(rateLimiter, rateLimitFor(config, 'loginIp'), request, reply, {
      account: rateLimitFor(config, 'loginAccount'), accountIdentity: body.email?.trim().toLowerCase() ?? null,
    }))) return reply
    if (body.providerId && body.providerId !== LOCAL_AUTH_PROVIDER_ID) {
      if (!body.code || !body.codeVerifier || !body.redirectUri) {
        sendApiError(reply, 400, 'EXTERNAL_AUTH_INCOMPLETE',
          'providerId, code, codeVerifier, and redirectUri are required')
        return reply
      }
      const provider = resolveConfiguredAuthProvider(config, body.providerId)
      if (!provider) {
        sendApiError(reply, 404, 'PROVIDER_NOT_FOUND', 'Auth provider was not found', 'providerId')
        return reply
      }
      // Every hosted human identity, profile and membership comes from UOA.
      // A generic OIDC profile cannot create a parallel local identity path.
      if (provider.type !== 'uoa') {
        sendApiError(reply, 401, 'EXTERNAL_AUTH_FAILED', 'A verified UnlikeOtherAI session is required')
        return reply
      }
      try {
        if (body.expectedTeam && recoveryBearer) {
          const original = await createSessionTeamAdmission(authSecret, deps.authAdmissionDependencies)(recoveryBearer)
          if (!(await guardAuthAccount(rateLimiter, rateLimitFor(config, 'refreshAccount'),
            original.authority.scope.principalId, reply))) return reply
        }
        const result = body.expectedTeam && recoveryBearer && recoveryCookie
          ? await establishOriginalUoaTeamSwitch({ authSecret, config, prisma, bearer: recoveryBearer,
            rawCookie: recoveryCookie, target: body.expectedTeam, encryption: deps.encryptionKeyRing,
            recovery: { provider, code: body.code, codeVerifier: body.codeVerifier,
              redirectUri: body.redirectUri, theme: body.theme },
            locale: body.locale, deps: deps.authAdmissionDependencies,
            onBootstrapError: (error) => request.log.error({ err: error }, 'Original target Team bootstrap failed'),
          })
          : await establishUoaCodeSession({ authSecret, config, prisma, provider,
          encryption: deps.encryptionKeyRing, code: body.code, codeVerifier: body.codeVerifier,
          redirectUri: body.redirectUri, theme: body.theme, locale: body.locale,
          userAgent: request.headers['user-agent'],
          clientType: parseSessionClientType(request.headers[SESSION_CLIENT_HEADER]),
          deps: deps.authAdmissionDependencies,
          onBootstrapError: (error) => request.log.error({ err: error }, 'Original Team global-agent bootstrap failed'),
        })
        setRefreshCookie(reply, result.cookie.rawToken, config,
          Math.max(1, Math.floor((result.cookie.expiresAt.getTime() - Date.now()) / 1000)))
        return createApiResponse({ token: result.token, me: result.me,
          ...(result.localeWriteFailed ? { localeWriteFailed: true } : {}) })
      } catch {
        sendApiError(reply, 401, 'EXTERNAL_AUTH_FAILED', 'The original UnlikeOtherAI Team could not be verified')
        return reply
      }
    }

    if (!localPasswordAuthEnabled(config)) {
      sendApiError(reply, 403, 'PASSWORD_AUTH_DISABLED', 'Sign in with your identity provider.')
      return reply
    }
    const { authenticateLocalPassword } = await import('../services/local-password-login.js')
    return authenticateLocalPassword(body, request, reply, deps, issueRefreshCookie)
  })
}

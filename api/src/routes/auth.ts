import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { setRefreshCookie } from '../lib/refresh-cookie.js'
import { issueRefreshToken } from '../services/refresh-token.js'
import {
  parseSessionClientType,
  SESSION_CLIENT_HEADER,
} from '../services/session-client.js'
import { registerAuthDebugLoginRoutes } from './auth-debug-login.js'
import { registerAuthAccountsRoute } from './auth-accounts.js'
import { registerAuthEnterpriseSsoRoutes } from './auth-enterprise-sso.js'
import { registerAuthCoreRoutes } from './auth-core.js'
import { registerAuthLandingTeamsRoute } from './auth-landing-teams.js'
import { registerAuthLoginRoute } from './auth-login.js'
import { registerAuthRefreshRoute } from './auth-refresh.js'
import { registerAuthSecurityRoutes } from './auth-security.js'
import { registerAuthUoaTeamRoute } from './auth-uoa-team.js'
import { registerAuthTenantHandoffRoute } from './auth-tenant-handoff.js'
import type { IssueRefreshCookie } from './auth-shared.js'
import type { RouteDeps } from './types.js'

export const createRefreshCookieIssuer = (deps: RouteDeps): IssueRefreshCookie => async (
  request: FastifyRequest,
  reply: FastifyReply,
  params,
) => {
  const { config, encryptionKeyRing, prisma } = deps
  const ttlSeconds = params.frameSession ? Math.min(config.auth.refreshTokenTtlSeconds, 30 * 60)
    : config.auth.refreshTokenTtlSeconds
  const { rawToken } = await issueRefreshToken(prisma, {
    userId: params.userId,
    ...(params.familyId ? { familyId: params.familyId } : {}),
    organizationId: params.organizationId,
    sessionId: params.sessionId,
    providerId: params.providerId,
    providerType: params.providerType,
    ...(params.uoaSession
      ? {
          encryption: encryptionKeyRing,
          uoaSession: {
            configUrl: params.uoaSession.exchange.configUrl,
            assurance: params.uoaSession.exchange.assurance,
            identity: params.uoaSession.identity,
            refreshToken: params.uoaSession.exchange.refreshToken,
            refreshTokenExpiresAt: new Date(
              Date.now()
              + params.uoaSession.exchange.refreshTokenExpiresInSeconds * 1000,
            ),
          },
        }
      : {}),
    ttlSeconds,
    frameSession: Boolean(params.frameSession),
    userAgent: request.headers['user-agent'] ?? null,
    clientType: parseSessionClientType(request.headers[SESSION_CLIENT_HEADER]),
    expectedPasswordHash: params.expectedPasswordHash,
  })
  if (params.frameSession) return { frameRefreshToken: rawToken }
  setRefreshCookie(reply, rawToken, config, ttlSeconds)
}

export const registerAuthRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const issueRefreshCookie = createRefreshCookieIssuer(deps)
  registerAuthEnterpriseSsoRoutes(app, deps)
  registerAuthDebugLoginRoutes(app, deps, issueRefreshCookie)
  registerAuthCoreRoutes(app, deps, issueRefreshCookie)
  registerAuthLoginRoute(app, deps, issueRefreshCookie)
  registerAuthRefreshRoute(app, deps)
  registerAuthRefreshRoute(app, deps, { frame: true })
  registerAuthSecurityRoutes(app, deps, issueRefreshCookie)
  registerAuthUoaTeamRoute(app, deps)
  registerAuthTenantHandoffRoute(app, deps)
  registerAuthAccountsRoute(app, deps)
  registerAuthLandingTeamsRoute(app, {
    authSecret: deps.authSecret,
    prisma: deps.prisma,
    uoaAssuranceResolver: deps.uoaAssuranceResolver,
    landingOrigins: deps.landingOrigins,
    teamHostBaseDomain: deps.teamHostBaseDomain,
    adminOrigin: process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN ?? null,
  })
}

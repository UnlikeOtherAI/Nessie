import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { sendApiError } from '../lib/api.js'
import {
  clearRefreshCookie,
  readAccountSlot,
  readRefreshCookie,
  type RefreshCookieSlot,
} from '../lib/refresh-cookie.js'
import { matchesLiveTenantHandoff, verifyTenantSessionHandoff } from '../services/tenant-session-handoff.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { hashRefreshToken } from '../services/refresh-token-crypto.js'
import {
  consumeRefreshToken,
  revokeRefreshTokenByRaw,
  UoaRefreshBindingError,
  UoaTeamSwitchError,
} from '../services/refresh-token.js'
import { UoaUnrecognizedRoleError } from '../services/uoa-roles.js'
import {
  UoaLocalSessionBindingError,
} from '../services/uoa-session-context.js'
import { createUoaRefreshCallbacks } from '../services/uoa-refresh-coordinator.js'
import {
  UoaSessionRefreshError,
} from '../services/uoa-session.js'
import {
  parseSessionClientType,
  SESSION_CLIENT_HEADER,
} from '../services/session-client.js'
import { guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import { completeConsumedAuthSession } from './auth-session-completion.js'
import type { RouteDeps } from './types.js'

export const replyToRefreshError = async (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
  input: {
    accountSlot?: RefreshCookieSlot
    config: RouteDeps['config']
    prisma: RouteDeps['prisma']
    rawToken: string
  },
): Promise<boolean> => {
  if (error instanceof UoaTeamSwitchError) {
    const statusCode = error.code === 'TEAM_SWITCH_CONFLICT' ? 409 : 403
    sendApiError(
      reply,
      statusCode,
      error.code,
      error.code === 'INTERACTION_REQUIRED'
        ? 'Sign in again to access the requested UnlikeOtherAI team.'
        : 'The pending UnlikeOtherAI team switch could not be completed.',
    )
    return true
  }
  // Role claims and stable bindings are definitive; network failures and an
  // expired in-process handoff remain retryable and must not retire the family.
  const definitive =
    error instanceof UoaRefreshBindingError
    || error instanceof UoaLocalSessionBindingError
    || error instanceof UoaUnrecognizedRoleError
    || (error instanceof UoaSessionRefreshError && error.definitive)
  if (definitive) {
    await revokeRefreshTokenByRaw(input.prisma, input.rawToken)
    clearRefreshCookie(reply, input.config, input.accountSlot)
    sendApiError(
      reply,
      401,
      'REFRESH_REAUTH_REQUIRED',
      'Sign in again to renew this UnlikeOtherAI session.',
    )
    return true
  }
  if (error instanceof UoaSessionRefreshError) {
    sendApiError(
      reply,
      503,
      'SSO_REFRESH_UNAVAILABLE',
      'UnlikeOtherAI session renewal is temporarily unavailable. Try again.',
    )
    return true
  }
  return false
}

const RefreshLocaleSchema = z.object({
  locale: z.enum(['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']).optional(),
  handoff: z.string().min(1).max(2048).optional(),
}).strict()

export const registerAuthRefreshRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const {
    authSecret,
    encryptionKeyRing,
    config,
    prisma,
    rateLimiter,
  } = deps

  app.post('/api/auth/refresh', { config: { public: true } }, async (request, reply) => {
    const localeInput = RefreshLocaleSchema.safeParse(request.body ?? {})
    if (!localeInput.success) {
      sendApiError(reply, 400, 'INVALID_LOCALE', 'Choose a supported language.')
      return reply
    }
    // CSRF posture for this cookie-bearing route: the refresh cookie is
    // SameSite=None in production (admin and API are sibling subdomains —
    // deliberate), so a cross-site browser request DOES present it. A present
    // Origin must therefore name an origin this deployment serves. An absent
    // Origin is not a browser — the CLI, the desktop app and curl send none —
    // and is allowed through; only a present, unallowed Origin is refused.
    const origin = deps.parseHeaderValue(request.headers.origin)
    if (
      origin
      && !isOriginAllowed({
        allowedOrigins: deps.allowedCorsOrigins,
        mode: config.mode,
        origin,
        teamHostBaseDomain: deps.teamHostBaseDomain,
      })
    ) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return reply
    }
    const handoff = localeInput.data.handoff
      ? verifyTenantSessionHandoff(localeInput.data.handoff, authSecret, origin ?? '') : null
    if (localeInput.data.handoff && !handoff) {
      return sendApiError(reply, 401, 'HANDOFF_INVALID', 'Sign in again to open this team address.')
    }
    const accountSlot = handoff ? handoff.accountSlot : readAccountSlot(request)
    const rawToken = readRefreshCookie(request, accountSlot)
    if (!rawToken) {
      sendApiError(reply, 401, 'NO_REFRESH_TOKEN', 'No refresh token')
      return reply
    }
    // Brute-force guard on the token-consumption surface: per-IP up front;
    // the per-account counter binds to the resolved user once the presented
    // token identifies a session, so stolen-cookie sprays converge on one
    // account bucket regardless of source IP.
    if (
      !(await guardAuthRequest(
        rateLimiter,
        rateLimitFor(config, 'refreshIp'),
        request,
        reply,
      ))
    ) {
      return reply
    }
    // Resolve the presented token's owner up front so the per-account
    // counter binds to the credential itself, before any rotation work runs.
    const tokenHint = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(rawToken) },
      select: { userId: true },
    })
    if (
      tokenHint
      && !(await guardAuthRequest(
        rateLimiter,
        rateLimitFor(config, 'refreshAccount'),
        request,
        reply,
        { accountIdentity: tokenHint.userId },
      ))
    ) {
      return reply
    }

    if (handoff && !await matchesLiveTenantHandoff(prisma, handoff, rawToken)) {
      return sendApiError(reply, 401, 'HANDOFF_INVALID', 'Sign in again to open this team address.')
    }

    let consumed: Awaited<ReturnType<typeof consumeRefreshToken>>
    try {
      consumed = await consumeRefreshToken(prisma, {
        authSecret,
        encryption: encryptionKeyRing,
        rawToken,
        ttlSeconds: config.auth.refreshTokenTtlSeconds,
        localeToWrite: localeInput.data.locale,
        userAgent: request.headers['user-agent'] ?? null,
        clientType: parseSessionClientType(request.headers[SESSION_CLIENT_HEADER]),
        ...createUoaRefreshCallbacks(prisma, {
          onSystemAgentsBootstrapError: (error) =>
            request.log.error({ err: error }, 'system_agents_bootstrap_failed'),
        }),
      })
    } catch (error) {
      if (await replyToRefreshError(reply, error, { accountSlot, config, prisma, rawToken })) return reply
      throw error
    }
    if (!consumed.ok) {
      clearRefreshCookie(reply, config, accountSlot)
      sendApiError(reply, 401, 'REFRESH_INVALID', 'Refresh token is invalid or expired')
      return reply
    }

    return completeConsumedAuthSession(deps, reply, {
      consumed,
      ...(handoff ? { accountSlot } : {}),
      presentedRawToken: rawToken,
      userAgent: request.headers['user-agent'] ?? null,
    })
  })
}

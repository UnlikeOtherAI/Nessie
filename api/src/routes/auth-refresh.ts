import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { sendApiError } from '../lib/api.js'
import { clearRefreshCookie, readAccountSlot, readRefreshCookie } from '../lib/refresh-cookie.js'
import { matchesLiveTenantHandoff, verifyTenantSessionHandoff } from '../services/tenant-session-handoff.js'
import { admitsLandingEntry, verifyLandingEntry, type LandingEntryDeps } from '../services/landing-entry.js'
import { SignedInScopeUnavailableError } from '../services/signed-in-scope.js'
import { resolveUoaTeamAddress, UoaRosterUnavailableError } from '../services/uoa-org-roster.js'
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
import { registerSiteAgentSessionEndRoute } from './site-agent-session.js'
import { completeConsumedAuthSession } from './auth-session-completion.js'
import type { RouteDeps } from './types.js'
import { interfaceAppUrlOfTeam } from '../services/team-app-address.js'
import { sessionSignedInHere } from '../lib/app-interface.js'
import { readSessionApps } from '../services/auth-session-registry.js'

const RefreshLocaleSchema = z.object({
  locale: z.enum(['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']).optional(),
  frameRefreshToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
  handoff: z.string().min(1).max(2048).optional(),
  landingEntry: z.string().min(1).max(8192).optional(),
  landingTarget: z.string().url().max(4096).optional(),
}).strict()

export const registerAuthRefreshRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
  { frame = false, landingEntry: entryDeps }: { frame?: boolean; landingEntry?: Omit<LandingEntryDeps, 'authSecret'> } = {},
): void => {
  const {
    authSecret,
    encryptionKeyRing,
    config,
    prisma,
    rateLimiter,
  } = deps

  if (frame) registerSiteAgentSessionEndRoute(app, deps)
  const path = frame ? '/api/auth/site-agent/refresh' : '/api/auth/refresh'
  app.post(path, { config: { public: true } }, async (request, reply) => {
    const localeInput = RefreshLocaleSchema.safeParse(request.body ?? {})
    if (!localeInput.success || (frame ? !localeInput.data.frameRefreshToken || localeInput.data.handoff
      || localeInput.data.landingEntry || localeInput.data.landingTarget : localeInput.data.frameRefreshToken)
      || (Boolean(localeInput.data.landingEntry) !== Boolean(localeInput.data.landingTarget))
      || (localeInput.data.handoff && localeInput.data.landingEntry)) {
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
    if (frame && origin !== deps.siteAgentFrameOrigin) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the protected site agent frame.')
    }
    const handoff = localeInput.data.handoff
      ? verifyTenantSessionHandoff(localeInput.data.handoff, authSecret, origin ?? '') : null
    if (localeInput.data.handoff && !handoff) {
      return sendApiError(reply, 401, 'HANDOFF_INVALID', 'Sign in again to open this team address.')
    }
    const entry = localeInput.data.landingEntry && localeInput.data.landingTarget
      ? verifyLandingEntry(localeInput.data.landingEntry, authSecret, origin ?? '', localeInput.data.landingTarget) : null
    if (localeInput.data.landingEntry && !entry) {
      return sendApiError(reply, 401, 'LANDING_ENTRY_INVALID', 'Open this team from the homepage again.')
    }
    const accountSlot = entry ? entry.accountSlot : handoff ? handoff.accountSlot : readAccountSlot(request)
    const rawToken = frame ? localeInput.data.frameRefreshToken : readRefreshCookie(request, accountSlot)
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
      select: { userId: true, sessionId: true },
    })
    if (
      tokenHint
      && !(await guardAuthRequest(
        rateLimiter,
        rateLimitFor(config, 'refreshAccount'),
        request,
        reply,
        { accountOnly: true, accountIdentity: tokenHint.userId },
      ))
    ) {
      return reply
    }
    // The cookies are the API's, so both apps' sign-ins reach this route from
    // either address. At the other app's address a sign-in is not there at
    // all: answered as no cookie is, and nothing is rotated, revoked or cleared,
    // because it is still signed in where it belongs.
    if (tokenHint) {
      const sessionApp = (await readSessionApps(prisma, [tokenHint.sessionId])).get(tokenHint.sessionId) ?? 'work'
      if (!sessionSignedInHere(sessionApp, request)) {
        sendApiError(reply, 401, 'NO_REFRESH_TOKEN', 'No refresh token')
        return reply
      }
    }

    if (handoff && !await matchesLiveTenantHandoff(prisma, handoff, rawToken)) {
      return sendApiError(reply, 401, 'HANDOFF_INVALID', 'Sign in again to open this team address.')
    }
    if (entry) {
      try {
        const admitted = await admitsLandingEntry(prisma, entry, rawToken, entryDeps ? { ...entryDeps, authSecret } : {
          authSecret,
          adminOrigin: process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN ?? null,
          teamHostBaseDomain: deps.teamHostBaseDomain,
          resolveTeamAddress: (teamId) => resolveUoaTeamAddress({ teamId }),
          resolveInterfaceAppUrl: (teamId) => interfaceAppUrlOfTeam(prisma, teamId),
          uoaDirectoryRefreshDeps: { assuranceResolver: deps.uoaAssuranceResolver },
        })
        if (!admitted) return sendApiError(reply, 401, 'LANDING_ENTRY_INVALID', 'Open this team from the homepage again.')
      } catch (error) {
        if (!(error instanceof UoaRosterUnavailableError || error instanceof SignedInScopeUnavailableError)) throw error
        return sendApiError(reply, 503, 'LANDING_ENTRY_UNAVAILABLE', 'This team address could not be verified.')
      }
    }

    let consumed: Awaited<ReturnType<typeof consumeRefreshToken>>
    try {
      consumed = await consumeRefreshToken(prisma, {
        authSecret,
        encryption: encryptionKeyRing,
        rawToken,
        ttlSeconds: frame ? Math.min(config.auth.refreshTokenTtlSeconds, 30 * 60) : config.auth.refreshTokenTtlSeconds,
        localeToWrite: localeInput.data.locale,
        userAgent: request.headers['user-agent'] ?? null,
        clientType: parseSessionClientType(request.headers[SESSION_CLIENT_HEADER]),
        ...createUoaRefreshCallbacks(prisma, {
          encryption: deps.encryptionKeyRing,
          assuranceResolver: deps.uoaAssuranceResolver,
          onSystemAgentsBootstrapError: (error) =>
            request.log.error({ err: error }, 'system_agents_bootstrap_failed'),
        }),
      })
    } catch (error) {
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
        return reply
      }
      // An unrecognised role claim is definitive, not transient: renewing the
      // session would have to project a standing Nessie cannot express, so the
      // family is revoked and the person re-authenticates instead.
      const definitive =
        error instanceof UoaRefreshBindingError
        || error instanceof UoaLocalSessionBindingError
        || error instanceof UoaUnrecognizedRoleError
        || (error instanceof UoaSessionRefreshError && error.definitive)
      if (definitive) {
        await revokeRefreshTokenByRaw(prisma, rawToken)
        if (!frame) clearRefreshCookie(reply, config, accountSlot)
        sendApiError(
          reply,
          401,
          'REFRESH_REAUTH_REQUIRED',
          'Sign in again to renew this UnlikeOtherAI session.',
        )
        return reply
      }
      if (error instanceof UoaSessionRefreshError) {
        sendApiError(
          reply,
          503,
          'SSO_REFRESH_UNAVAILABLE',
          'UnlikeOtherAI session renewal is temporarily unavailable. Try again.',
        )
        return reply
      }
      throw error
    }
    if (!consumed.ok) {
      if (!frame) clearRefreshCookie(reply, config, accountSlot)
      sendApiError(reply, 401, 'REFRESH_INVALID', 'Refresh token is invalid or expired')
      return reply
    }

    // The address's team, as the proof's issuer verified it, so the tenant
    // need not ask `/api/hosts/team` again (team-hosts.md).
    const tenantTeam = handoff?.team ?? (entry?.target.kind === 'uoa'
      ? { externalOrgId: entry.target.organizationId, externalTeamId: entry.target.teamId } : undefined)
    return completeConsumedAuthSession(deps, reply, {
      consumed, frameSession: frame,
      ...(handoff || entry ? { accountSlot } : {}),
      ...(tenantTeam ? { tenantTeam } : {}),
        ...(handoff?.teamPath !== undefined ? { tenantTeamPath: handoff.teamPath } : {}),
      presentedRawToken: rawToken,
      userAgent: request.headers['user-agent'] ?? null,
    })
  })
}

import type { FastifyInstance } from 'fastify'

import { verifySessionToken } from '../auth/session.js'
import { UoaTeamSwitchRequestSchema } from '../contracts/auth.js'
import { parseInput, sendApiError } from '../lib/api.js'
import { clearRefreshCookie, readRefreshCookie } from '../lib/refresh-cookie.js'
import {
  consumeRefreshToken,
  revokeRefreshTokenByRaw,
  UoaRefreshBindingError,
  UoaTeamSwitchError,
} from '../services/refresh-token.js'
import { hashRefreshToken } from '../services/refresh-token-crypto.js'
import { createUoaRefreshCallbacks } from '../services/uoa-refresh-coordinator.js'
import { UoaLocalSessionBindingError } from '../services/uoa-session-context.js'
import { identityMatchesTarget } from '../services/uoa-team-switch-intent.js'
import { UoaSessionRefreshError } from '../services/uoa-session.js'
import {
  parseSessionClientType,
  SESSION_CLIENT_HEADER,
} from '../services/session-client.js'
import { guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import { appOfClaims, teamInApp } from '../lib/app-interface.js'
import { readUoaTeamAppInterfaces } from '../services/uoa-team-app.js'
import { completeConsumedAuthSession } from './auth-session-completion.js'
import { teamSwitchHandoff } from './auth-browser-handoff.js'
import type { RouteDeps } from './types.js'

const sendSwitchFailure = (
  reply: Parameters<typeof sendApiError>[0],
  error: UoaTeamSwitchError,
): unknown => sendApiError(
  reply,
  error.code === 'TEAM_SWITCH_CONFLICT' ? 409 : 403,
  error.code,
  error.code === 'INTERACTION_REQUIRED'
    ? 'Sign in again to access the requested UnlikeOtherAI team.'
    : error.code === 'TEAM_NOT_AVAILABLE'
      ? 'That UnlikeOtherAI team is not available for Nessie.'
      : 'The team switch conflicted with another session rotation. Try again.',
)

export const registerAuthUoaTeamRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const {
    authSecret,
    config,
    getAuthorizationToken,
    prisma,
    rateLimiter,
    requireActorContext,
  } = deps

  app.post('/api/auth/uoa/team', { config: { sessionAuthority: 'organization', withoutAppTeam: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseInput(UoaTeamSwitchRequestSchema, request.body, reply)
    if (!parsed) return reply
    const { browserHandoff, ...body } = parsed
    const bearer = getAuthorizationToken(request)
    const verification = bearer ? (await verifySessionToken(bearer, authSecret)) : null
    const source = verification?.ok ? verification.claims : null
    if (
      !source
      || source.providerType !== 'uoa'
      || !source.uoaIdentity
      || source.uoaIdentity.tokenVersion === null
      || source.sub !== actorContext.actor.actorId
    ) {
      sendApiError(
        reply,
        403,
        'INTERACTION_REQUIRED',
        'Sign in with UnlikeOtherAI before switching its team.',
      )
      return reply
    }
    // A team of the other app is not one this session can enter: answered as
    // a team the sign-in service does not offer, before anything is consumed
    // (docs/standards/team-hosts.md, "Two apps, one sign-in").
    const targetInterface = (await readUoaTeamAppInterfaces(prisma, [body], source.sub))(body)
    if (!teamInApp(targetInterface, appOfClaims(source))) {
      sendApiError(reply, 403, 'TEAM_NOT_AVAILABLE', 'That UnlikeOtherAI team is not available for Nessie.')
      return reply
    }
    const rawToken = readRefreshCookie(request)
    if (!rawToken) {
      sendApiError(reply, 401, 'NO_REFRESH_TOKEN', 'No refresh token')
      return reply
    }
    if (!(await guardAuthRequest(
      rateLimiter,
      rateLimitFor(config, 'refreshIp'),
      request,
      reply,
    ))) return reply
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
        { accountOnly: true, accountIdentity: tokenHint.userId },
      ))
    ) return reply

    // A session standing in an organisation-wide team still holds the
    // credential UOA issued for the person's own team. Going back to that team
    // asks UOA for nothing: it is an ordinary rotation that forgets the
    // organisation-wide team (completion below), not a switch UOA would
    // refuse as "already scoped to that team".
    const returningToOwnTeam = identityMatchesTarget(source.uoaIdentity, body)
    let consumed: Awaited<ReturnType<typeof consumeRefreshToken>>
    try {
      consumed = await consumeRefreshToken(prisma, {
        authSecret,
        encryption: deps.encryptionKeyRing,
        rawToken,
        ttlSeconds: config.auth.refreshTokenTtlSeconds,
        userAgent: request.headers['user-agent'] ?? null,
        clientType: parseSessionClientType(request.headers[SESSION_CLIENT_HEADER]),
        ...(returningToOwnTeam ? {} : { uoaTeamSwitch: {
          sourceIdentity: source.uoaIdentity,
          sourceProviderId: source.providerId,
          sourceSessionId: source.sid,
          sourceUserId: source.sub,
          target: body,
        } }),
        ...createUoaRefreshCallbacks(prisma, {
          encryption: deps.encryptionKeyRing,
          assuranceResolver: deps.uoaAssuranceResolver,
          onSystemAgentsBootstrapError: (error) =>
            request.log.error({ err: error }, 'system_agents_bootstrap_failed'),
        }),
      })
    } catch (error) {
      if (error instanceof UoaTeamSwitchError) {
        sendSwitchFailure(reply, error)
        return reply
      }
      const definitive =
        error instanceof UoaRefreshBindingError
        || error instanceof UoaLocalSessionBindingError
        || (error instanceof UoaSessionRefreshError && error.definitive)
      if (definitive) {
        await revokeRefreshTokenByRaw(prisma, rawToken)
        clearRefreshCookie(reply, config)
        sendApiError(
          reply,
          401,
          'TEAM_SWITCH_REAUTH_REQUIRED',
          'Sign in again before switching UnlikeOtherAI teams.',
        )
        return reply
      }
      if (error instanceof UoaSessionRefreshError) {
        sendApiError(
          reply,
          503,
          'TEAM_SWITCH_UNAVAILABLE',
          'UnlikeOtherAI team switching is temporarily unavailable. Try again.',
        )
        return reply
      }
      throw error
    }
    if (!consumed.ok) {
      clearRefreshCookie(reply, config)
      sendApiError(
        reply,
        401,
        'TEAM_SWITCH_REAUTH_REQUIRED',
        'Sign in again before switching UnlikeOtherAI teams.',
      )
      return reply
    }
    // The team the switch landed on, as the rotated UOA credential names it.
    const switched = consumed.uoaIdentity
    return completeConsumedAuthSession(deps, reply, {
      consumed,
      forgetOrganizationWideTeam: true,
      presentedRawToken: rawToken,
      ...(browserHandoff && switched ? { tenantHandoff: teamSwitchHandoff(request, deps,
        { externalOrgId: switched.organizationId, externalTeamId: switched.teamId }) } : {}),
    })
  })
}

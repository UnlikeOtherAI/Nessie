import type { FastifyReply } from 'fastify'
import { MeResponseSchema, UserPreferencesSchema } from '@nessie/schemas'

import type { SessionTokenClaims } from '../auth/session.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { clearRefreshCookie, readAccountSlot, setRefreshCookie, type RefreshCookieSlot } from '../lib/refresh-cookie.js'
import type { BrowserSessionBinding } from '../services/browser-session-proof.js'
import type { HandoffTeam } from '../services/tenant-session-handoff.js'
import { buildMeResponse } from '../services/auth.js'
import { rememberEnteredOrganizationWideTeam } from '../services/auth-session-registry.js'
import { resolveEnteredOrganizationWideTeam } from '../services/organization-wide-session.js'
import type { ConsumeRefreshTokenResult } from '../services/refresh-token.js'
import { revokeRefreshTokenByRaw } from '../services/refresh-token.js'
import {
  resolveUoaLocalSessionContext,
  UoaLocalSessionBindingError,
  type UoaLocalSessionContext,
} from '../services/uoa-session-context.js'
import type { RouteDeps } from './types.js'
import { onComputerOwnerSession, type OwnerRecoveryDeps } from '../services/executor-owner-recovery.js'
import { UoaSessionAdmissionError } from '../services/uoa-session-admission.js'
import type { authorizeUoaRequest } from '../services/uoa-request-authorization.js'

type ConsumedSession = Extract<ConsumeRefreshTokenResult, { ok: true }>
type AuthSessionCompletionDeps = OwnerRecoveryDeps
  & Pick<RouteDeps, 'buildLocalSession' | 'buildSessionForUser'>
  & Partial<Pick<RouteDeps, 'invalidateSessionRevocationCache' | 'realtimeHub'>>

const dropSession = async (deps: AuthSessionCompletionDeps, sessionId?: string | null): Promise<void> => {
  if (!sessionId) return
  deps.invalidateSessionRevocationCache?.(sessionId)
  await deps.realtimeHub?.publishSessionRevocation(sessionId).catch(() => undefined)
}

/** Issue the common token/me/cookie response after refresh or UOA rescoping. */
export const completeConsumedAuthSession = async (
  deps: AuthSessionCompletionDeps,
  reply: FastifyReply,
  input: {
    frameSession?: boolean
    consumed: ConsumedSession
    accountSlot?: RefreshCookieSlot
    /** A team switch through the identity provider leaves an organisation-wide team. */
    forgetOrganizationWideTeam?: boolean
    presentedRawToken: string
    userAgent?: string | null
    authorizeUoaRequest?: typeof authorizeUoaRequest
    /** The team a redeemed handoff or landing entry was verified for, answered as `tenantTeam`. */
    tenantTeam?: HandoffTeam
    tenantTeamPath?: string | null
    /** Answers `tenantHandoff` with a proof for exactly the session this completion issues. */
    tenantHandoff?: (session: BrowserSessionBinding) => Promise<{ url: string } | null>
  },
): Promise<unknown> => {
  const {
    buildLocalSession,
    buildSessionForUser,
    config,
    prisma,
  } = deps
  const { consumed } = input
  // UOA rotation is already durable. Preserve its new handle even if a later
  // selected-context proof is temporarily unavailable; never strand healthy source A.
  const remainingTtlSeconds = Math.max(1, Math.ceil((consumed.expiresAt.getTime() - Date.now()) / 1_000))
  if (!input.frameSession) setRefreshCookie(reply, consumed.rawToken, config, remainingTtlSeconds, input.accountSlot)
  let uoaContext: UoaLocalSessionContext | undefined
  if (consumed.uoaIdentity) {
    try {
      uoaContext = await resolveUoaLocalSessionContext(prisma, {
        identity: consumed.uoaIdentity,
        userId: consumed.userId,
      }, { assuranceResolver: deps.uoaAssuranceResolver }, input.authorizeUoaRequest)
    } catch (error) {
      if (error instanceof UoaSessionAdmissionError) {
        return sendApiError(reply, error.reason === 'unavailable' ? 503 : 403,
          error.reason === 'unavailable' ? 'UOA_UNAVAILABLE' : 'SSO_TEAM_REAUTH_REQUIRED', error.message)
      }
      if (!(error instanceof UoaLocalSessionBindingError)) throw error
      const revoked = await revokeRefreshTokenByRaw(prisma, input.presentedRawToken)
      await dropSession(deps, revoked?.sessionId ?? consumed.sessionId)
      if (!input.frameSession) clearRefreshCookie(reply, config, input.accountSlot)
      return sendApiError(
        reply,
        401,
        'REFRESH_REAUTH_REQUIRED',
        'Sign in again to renew this UnlikeOtherAI session.',
      )
    }
  }

  const user = await prisma.user.findUnique({ where: { id: consumed.userId } })
  if (!user) {
    if (!input.frameSession) clearRefreshCookie(reply, config, input.accountSlot)
    return sendApiError(reply, 401, 'USER_NOT_FOUND', 'User no longer exists')
  }
  // A session that entered an organisation-wide team lands back in it; a
  // switch to a team the provider proves leaves it.
  const enteredOrganizationWideTeam = input.forgetOrganizationWideTeam
    ? await rememberEnteredOrganizationWideTeam(prisma, { sessionId: consumed.sessionId, teamId: null })
      .then(() => null)
    : await resolveEnteredOrganizationWideTeam(prisma, {
        organizationId: uoaContext?.organizationId ?? null,
        sessionId: consumed.sessionId,
        userId: consumed.userId,
        identity: consumed.uoaIdentity,
      })
  let session: Awaited<ReturnType<typeof buildSessionForUser>>
  try {
    session = enteredOrganizationWideTeam
    ? await buildSessionForUser({
        organizationId: enteredOrganizationWideTeam.organizationId,
        projectId: enteredOrganizationWideTeam.projectId,
        providerId: consumed.providerId,
        providerType: consumed.providerType as SessionTokenClaims['providerType'],
        roles: [enteredOrganizationWideTeam.role],
        sessionId: consumed.sessionId,
        teamId: enteredOrganizationWideTeam.teamId,
        ...(consumed.uoaIdentity ? { uoaIdentity: consumed.uoaIdentity } : {}),
        userAgent: input.userAgent,
        userId: consumed.userId,
      })
    : uoaContext && consumed.uoaIdentity
    ? await buildSessionForUser({
        organizationId: uoaContext.organizationId,
        projectId: uoaContext.projectId,
        providerId: consumed.providerId,
        providerType: consumed.providerType as SessionTokenClaims['providerType'],
        roles: [uoaContext.role],
        sessionId: consumed.sessionId,
        teamId: uoaContext.teamId,
        uoaIdentity: consumed.uoaIdentity,
        userAgent: input.userAgent,
        userId: consumed.userId,
      })
    : await buildLocalSession(
        consumed.userId,
        [],
        {
          providerId: consumed.providerId,
          providerType: consumed.providerType as SessionTokenClaims['providerType'],
        },
        { sessionId: consumed.sessionId, userAgent: input.userAgent },
      )
  } catch (error) {
    if (!(error instanceof UoaSessionAdmissionError) || error.reason === 'unavailable') throw error
    if (enteredOrganizationWideTeam && uoaContext && consumed.uoaIdentity) {
      await rememberEnteredOrganizationWideTeam(prisma, { sessionId: consumed.sessionId, teamId: null })
      try {
        session = await buildSessionForUser({
          ...uoaContext, providerId: consumed.providerId,
          providerType: consumed.providerType as SessionTokenClaims['providerType'], roles: [uoaContext.role],
          sessionId: consumed.sessionId, uoaIdentity: consumed.uoaIdentity,
          userAgent: input.userAgent, userId: consumed.userId,
        })
      } catch (sourceError) {
        if (!(sourceError instanceof UoaSessionAdmissionError) || sourceError.reason === 'unavailable') throw sourceError
        const revoked = await revokeRefreshTokenByRaw(prisma, consumed.rawToken)
        await dropSession(deps, revoked?.sessionId ?? consumed.sessionId)
        if (!input.frameSession) clearRefreshCookie(reply, config, input.accountSlot)
        return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED', sourceError.message)
      }
    } else {
      const revoked = await revokeRefreshTokenByRaw(prisma, consumed.rawToken)
      await dropSession(deps, revoked?.sessionId ?? consumed.sessionId)
      if (!input.frameSession) clearRefreshCookie(reply, config, input.accountSlot)
      return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED', error.message)
    }
  }
  const me = MeResponseSchema.parse(
    await buildMeResponse(prisma, user, session.claims, config, { assuranceResolver: deps.uoaAssuranceResolver }),
  )
  if (consumed.locale && consumed.uoaIdentity) {
    const locale = UserPreferencesSchema.shape.language.safeParse(consumed.locale)
    if (locale.success) {
      me.user.preferences = { ...(me.user.preferences ?? {}), language: locale.data }
    }
  }
  const tenantHandoff = input.tenantHandoff && !input.frameSession
    ? await input.tenantHandoff({
        accountSlot: input.accountSlot !== undefined ? input.accountSlot : readAccountSlot(reply.request),
        familyId: consumed.familyId, sessionId: consumed.sessionId,
        tokenVersion: session.claims.tv ?? 0, userId: consumed.userId,
      })
    : null
  onComputerOwnerSession(deps, session.claims)
  return createApiResponse({
    token: session.token,
    ...(input.frameSession ? { frameRefreshToken: consumed.rawToken } : {}),
    me,
    ...(input.accountSlot !== undefined ? { accountSlot: input.accountSlot } : {}),
    ...(consumed.localeWriteFailed ? { localeWriteFailed: true } : {}),
    ...(input.tenantTeam ? { tenantTeam: input.tenantTeam } : {}),
    ...(input.tenantTeamPath !== undefined ? { tenantTeamPath: input.tenantTeamPath } : {}),
    ...(tenantHandoff ? { tenantHandoff } : {}),
  })
}

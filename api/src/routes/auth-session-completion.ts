import type { FastifyReply } from 'fastify'
import { MeResponseSchema, UserPreferencesSchema } from '@nessie/schemas'

import type { SessionTokenClaims } from '../auth/session.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { clearRefreshCookie, setRefreshCookie, type RefreshCookieSlot } from '../lib/refresh-cookie.js'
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

type ConsumedSession = Extract<ConsumeRefreshTokenResult, { ok: true }>

/** Issue the common token/me/cookie response after refresh or UOA rescoping. */
export const completeConsumedAuthSession = async (
  deps: RouteDeps,
  reply: FastifyReply,
  input: {
    consumed: ConsumedSession
    accountSlot?: RefreshCookieSlot
    /** A team switch through the identity provider leaves an organisation-wide team. */
    forgetOrganizationWideTeam?: boolean
    presentedRawToken: string
    userAgent?: string | null
  },
): Promise<unknown> => {
  const {
    buildLocalSession,
    buildSessionForUser,
    config,
    prisma,
  } = deps
  const { consumed } = input
  let uoaContext: UoaLocalSessionContext | undefined
  if (consumed.uoaIdentity) {
    try {
      uoaContext = await resolveUoaLocalSessionContext(prisma, {
        identity: consumed.uoaIdentity,
        userId: consumed.userId,
      })
    } catch (error) {
      if (!(error instanceof UoaLocalSessionBindingError)) throw error
      await revokeRefreshTokenByRaw(prisma, input.presentedRawToken)
      clearRefreshCookie(reply, config, input.accountSlot)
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
    clearRefreshCookie(reply, config, input.accountSlot)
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
      })
  const session = enteredOrganizationWideTeam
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
        roles: uoaContext.role ? [uoaContext.role] : [],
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
  const remainingTtlSeconds = Math.max(
    1,
    Math.ceil((consumed.expiresAt.getTime() - Date.now()) / 1_000),
  )
  setRefreshCookie(
    reply,
    consumed.rawToken,
    config,
    remainingTtlSeconds,
    input.accountSlot,
  )
  const me = MeResponseSchema.parse(
    await buildMeResponse(prisma, user, session.claims, config),
  )
  if (consumed.locale && consumed.uoaIdentity) {
    const locale = UserPreferencesSchema.shape.language.safeParse(consumed.locale)
    if (locale.success) {
      me.user.preferences = { ...(me.user.preferences ?? {}), language: locale.data }
    }
  }
  return createApiResponse({
    token: session.token,
    me,
    ...(input.accountSlot !== undefined ? { accountSlot: input.accountSlot } : {}),
    ...(consumed.localeWriteFailed ? { localeWriteFailed: true } : {}),
  })
}

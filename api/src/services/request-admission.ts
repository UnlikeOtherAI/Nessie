import type { PrismaClient, User } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  isSessionTokenRevoked,
  verifySessionToken,
  type SessionTokenClaims,
} from '../auth/session.js'
import { createActorContextFromClaims } from './auth.js'
import { hasActiveUserSession } from './refresh-session-management.js'
import {
  authorizeUoaRequest,
  type UoaRequestAuthorization,
} from './uoa-request-authorization.js'

export type AuthenticatedRequestState = {
  actorContext: AuthorizedActionContext
  claims: SessionTokenClaims
  user: User
  /** Fresh /org/me team bindings for this HTTP request only; never serialized into an action context. */
  uoaTeamIds?: string[]
  /** Bound organization ID verified by this same live /org/me request. */
  uoaOrganizationId?: string
}

export type RequestAdmissionDependencies = {
  authSecret: string
  isSessionRevokedById: (sessionId: string) => Promise<boolean>
  prisma: PrismaClient
  authorizeUoaRequest?: (
    organizationId: string,
    identity: SessionTokenClaims['uoaIdentity'],
  ) => Promise<UoaRequestAuthorization>
}

export type RequestAdmissionResult =
  | { kind: 'authenticated'; state: AuthenticatedRequestState }
  | {
      kind: 'refused'
      code:
        | 'AUTH_REQUIRED'
        | 'TOKEN_EXPIRED'
        | 'TOKEN_INVALID'
        | 'USER_NOT_FOUND'
        | 'TOKEN_REVOKED'
        | 'ORGANIZATION_ACCESS_REQUIRED'
        | 'ACCOUNT_DEACTIVATED'
        | 'ORGANIZATION_MEMBERSHIP_REQUIRED'
        | 'UOA_ACCESS_REVOKED'
        | 'UOA_AUTHORIZATION_UNAVAILABLE'
      message: string
    }

/** Token admission and live authority check, independent of the HTTP request/response. */
export const admitApiRequest = async (
  token: string | null,
  deps: RequestAdmissionDependencies,
): Promise<RequestAdmissionResult> => {
  const authorize = deps.authorizeUoaRequest ?? authorizeUoaRequest

  const refuse = (code: Exclude<RequestAdmissionResult, { kind: 'authenticated' }>['code'], message: string): RequestAdmissionResult =>
    ({ kind: 'refused', code, message })
  if (!token) return refuse('AUTH_REQUIRED', 'Missing or invalid authorization header')

    const verification = await verifySessionToken(token, deps.authSecret)
    if (!verification.ok) return refuse(verification.code, verification.message)

    const user = await deps.prisma.user.findUnique({
      where: { id: verification.claims.sub },
    })
    if (!user) return refuse('USER_NOT_FOUND', 'User no longer exists')

    if (isSessionTokenRevoked(verification.claims, user.tokenVersion)) {
      return refuse('TOKEN_REVOKED', 'Session has been revoked')
    }
    if (await deps.isSessionRevokedById(verification.claims.sid)) {
      return refuse('TOKEN_REVOKED', 'Session has been revoked')
    }
    if (!(await hasActiveUserSession(deps.prisma, verification.claims.sub, verification.claims.sid))) {
      return refuse('TOKEN_REVOKED', 'Session has been revoked')
    }

    const organization = await deps.prisma.organization.findUnique({
      where: { id: verification.claims.org },
      select: { externalOrgId: true },
    })
    if (!organization) {
      return refuse('ORGANIZATION_ACCESS_REQUIRED', 'This organisation is not available')
    }

    let membership: { role: string; deactivatedAt: Date | null } | null = null
    let uoaTeamIds: string[] | undefined
    let uoaOrganizationId: string | undefined
    if (organization.externalOrgId) {
      const identity = verification.claims.uoaIdentity
      if (!identity || !user.uoaSub || user.uoaSub !== identity.subject) {
        return refuse('UOA_ACCESS_REVOKED', 'Sign in with UnlikeOtherAI to verify your current access.')
      }
    } else {
      membership = await deps.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: verification.claims.org,
            userId: verification.claims.sub,
          },
        },
        select: { role: true, deactivatedAt: true },
      })
      if (membership?.deactivatedAt) {
        return refuse('ACCOUNT_DEACTIVATED', 'Your access to this organisation has been deactivated')
      }
    }

    if (!membership && !organization.externalOrgId) {
      return refuse(
        'ORGANIZATION_MEMBERSHIP_REQUIRED',
        'You are not a member of this organisation',
      )
    }

    const actorContext = createActorContextFromClaims(verification.claims)
    if (membership) actorContext.actor.roles = [membership.role]
    if (organization.externalOrgId) {
      const authorization = await authorize(organization.externalOrgId, verification.claims.uoaIdentity)
      if (authorization.status === 'unavailable') {
        return refuse('UOA_AUTHORIZATION_UNAVAILABLE', 'UnlikeOtherAI could not verify your access. Please retry.')
      }
      if (authorization.status === 'forbidden') {
        return refuse('UOA_ACCESS_REVOKED', 'Sign in with UnlikeOtherAI to verify your current access.')
      }
      actorContext.actor.roles = [authorization.role]
      actorContext.actionContext.uoaTeamRoles = authorization.teamRoles ?? {}
      uoaTeamIds = authorization.externalTeamIds
      uoaOrganizationId = organization.externalOrgId
    }
    return { kind: 'authenticated', state: {
      actorContext,
      claims: verification.claims,
      user,
      ...(uoaTeamIds ? { uoaTeamIds } : {}),
      ...(uoaOrganizationId ? { uoaOrganizationId } : {}),
    } }
}

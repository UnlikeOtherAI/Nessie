import type { PrismaClient, User } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  isSessionTokenRevoked,
  verifySessionToken,
  type SessionTokenClaims,
} from '../auth/session.js'
import { createActorContextFromClaims } from './auth.js'
import { hasActiveUserSession } from './refresh-session-management.js'
import { beginRequestUoaRead, retireRequestUoaRead } from './request-uoa-read.js'
import {
  authorizeUoaRequest,
  type UoaRequestAuthorization,
} from './uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'

export type AuthenticatedRequestState = {
  actorContext: AuthorizedActionContext
  claims: SessionTokenClaims
  user: User
  /** Fresh /org/me team bindings for this HTTP request only; never serialized into an action context. */
  uoaTeamIds?: string[]
  /** Bound organization ID verified by this same live /org/me request. */
  uoaOrganizationId?: string
} & (
  | { authority: 'selected-team'; me: null; selectedTeamAdmitted: true }
  | { authority: 'organization'; me: null; selectedTeamAdmitted: boolean }
)

export type RequestAdmissionDependencies = {
  authSecret: string
  isSessionRevokedById: (sessionId: string) => Promise<boolean>
  prisma: PrismaClient
  authorizeUoaRequest?: typeof authorizeUoaRequest
}

export type RequestAdmissionOptions = {
  /** Organization routes may admit the live org role without admitting the session's selected team. */
  authority?: 'organization' | 'selected-team'
  /** Only a declared read route may reuse this request's in-flight UOA read. */
  reuseUoaRead?: boolean
  method?: string
  websocket?: boolean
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
        | 'UOA_SELECTED_TEAM_REQUIRED'
        | 'UOA_ACCESS_REVOKED'
        | 'UOA_AUTHORIZATION_UNAVAILABLE'
      message: string
    }

/** Token and live-authority admission, independent of Fastify request/response objects. */
export const admitApiRequest = async (
  token: string | null,
  deps: RequestAdmissionDependencies,
  options: RequestAdmissionOptions = {},
): Promise<RequestAdmissionResult> => {
  const authorize = deps.authorizeUoaRequest ?? authorizeUoaRequest
  const refuse = (
    code: Exclude<RequestAdmissionResult, { kind: 'authenticated' }>['code'], message: string,
  ): RequestAdmissionResult => ({ kind: 'refused', code, message })
  if (!token) return refuse('AUTH_REQUIRED', 'Missing or invalid authorization header')

  const verification = await verifySessionToken(token, deps.authSecret)
  if (!verification.ok) return refuse(verification.code, verification.message)

  const user = await deps.prisma.user.findUnique({ where: { id: verification.claims.sub } })
  if (!user) return refuse('USER_NOT_FOUND', 'User no longer exists')
  if (isSessionTokenRevoked(verification.claims, user.tokenVersion)
    || await deps.isSessionRevokedById(verification.claims.sid)
    || !(await hasActiveUserSession(deps.prisma, verification.claims.sub, verification.claims.sid))) {
    return refuse('TOKEN_REVOKED', 'Session has been revoked')
  }

  const organization = await deps.prisma.organization.findUnique({
    where: { id: verification.claims.org },
    select: { externalOrgId: true },
  })
  if (!organization) return refuse('ORGANIZATION_ACCESS_REQUIRED', 'This organisation is not available')

  const actorContext = createActorContextFromClaims(verification.claims)
  const organizationAuthority = options.authority === 'organization'
  if (organizationAuthority) actorContext.tenant = { organizationId: actorContext.tenant.organizationId }
  let membership: { role: string; deactivatedAt: Date | null } | null = null
  let uoaTeamIds: string[] | undefined
  let uoaOrganizationId: string | undefined
  let selectedTeamAdmitted = true

  if (organization.externalOrgId) {
    const identity = verification.claims.uoaIdentity
    if (!identity || !user.uoaSub || user.uoaSub !== identity.subject) {
      return refuse('UOA_ACCESS_REVOKED', 'Sign in with UnlikeOtherAI to verify your current access.')
    }
    const canReuseRead = !organizationAuthority && options.reuseUoaRead === true
      && !options.websocket && (options.method === 'GET' || options.method === 'HEAD')
    const uoaReadScope = canReuseRead ? beginRequestUoaRead(actorContext) : undefined
    let authorization: UoaRequestAuthorization
    try {
      authorization = await authorize(organization.externalOrgId, identity, { uoaReadScope })
      if (authorization.status === 'allowed') {
        selectedTeamAdmitted = await admitsUoaSelectedTeam(deps.prisma, {
          organizationId: verification.claims.org,
          externalOrganizationId: organization.externalOrgId,
          teamId: verification.claims.team,
        }, authorization)
      }
    } catch (error) {
      retireRequestUoaRead(actorContext)
      throw error
    }
    if (authorization.status === 'unavailable') {
      retireRequestUoaRead(actorContext)
      return refuse('UOA_AUTHORIZATION_UNAVAILABLE', 'UnlikeOtherAI could not verify your access. Please retry.')
    }
    if (authorization.status === 'forbidden') {
      retireRequestUoaRead(actorContext)
      return refuse('UOA_ACCESS_REVOKED', 'Sign in with UnlikeOtherAI to verify your current access.')
    }
    if (!selectedTeamAdmitted && !organizationAuthority) {
      retireRequestUoaRead(actorContext)
      return refuse('UOA_SELECTED_TEAM_REQUIRED', 'Renew your session to verify your current team access.')
    }
    actorContext.actor.roles = [authorization.role]
    actorContext.actionContext.uoaTeamRoles = authorization.teamRoles ?? {}
    uoaTeamIds = authorization.externalTeamIds
    uoaOrganizationId = organization.externalOrgId
  } else {
    membership = await deps.prisma.organizationMember.findUnique({
      where: { organizationId_userId: {
        organizationId: verification.claims.org,
        userId: verification.claims.sub,
      } },
      select: { role: true, deactivatedAt: true },
    })
    if (membership?.deactivatedAt) {
      return refuse('ACCOUNT_DEACTIVATED', 'Your access to this organisation has been deactivated')
    }
    if (!membership) {
      return refuse('ORGANIZATION_MEMBERSHIP_REQUIRED', 'You are not a member of this organisation')
    }
    actorContext.actor.roles = [membership.role]
  }

  const identityFacts = {
    actorContext,
    claims: verification.claims,
    user,
    ...(uoaTeamIds ? { uoaTeamIds } : {}),
    ...(uoaOrganizationId ? { uoaOrganizationId } : {}),
  }
  if (organizationAuthority) {
    return { kind: 'authenticated', state: {
      ...identityFacts,
      authority: 'organization',
      me: null,
      selectedTeamAdmitted,
    } }
  }
  return { kind: 'authenticated', state: {
    ...identityFacts,
    authority: 'selected-team',
    me: null,
    selectedTeamAdmitted: true,
  } }
}

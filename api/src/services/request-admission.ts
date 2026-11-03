import type { NessieConfig } from '@nessie/config'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient, User } from '@prisma/client'
import type {
  AuthorizedActionContext,
  MeResponse,
} from '@nessie/schemas'

import {
  isSessionTokenRevoked,
  verifySessionToken,
  type SessionTokenClaims,
} from '../auth/session.js'
import { sendApiError } from '../lib/api.js'
import { createActorContextFromClaims } from './auth.js'
import { hasActiveUserSession } from './refresh-session-management.js'
import {
  authorizeUoaRequest,
} from './uoa-request-authorization.js'
import { beginRequestUoaRead } from './request-uoa-read.js'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'
import { buildAdmittedMe } from './admitted-me.js'
import { mapUoaMemberRole } from './uoa-roles.js'
import {
  adoptActorHumanOrgMe, prepareActorHumanAuthority, recordRequestTiming,
  type HumanAuthorityAdmission, type HumanAuthorityDecision,
} from '@nessie/runtime'

export type AuthenticatedRequestState = {
  actorContext: AuthorizedActionContext
  claims: SessionTokenClaims
  user: User
  /** Me for this request, built on first use from the admission's own bounded UOA read. */
  readMe: () => Promise<MeResponse>
} & (
  | { authority: 'selected-team' }
  | { authority: 'organization'; selectedTeamAdmitted: boolean }
)

type RequestAdmissionDependencies = {
  authSecret: string
  config: NessieConfig
  getAuthorizationToken: (request: FastifyRequest) => string | null
  isSessionRevokedById: (sessionId: string) => Promise<boolean>
  prisma: PrismaClient
  authorizeUoaRequest?: typeof authorizeUoaRequest
  uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps
  humanAuthority?: HumanAuthorityAdmission
}

/**
 * Reads a bearer from the normal header, or from a WebSocket upgrade query
 * where browsers cannot set request headers.
 */
export const getAuthorizationToken = (request: FastifyRequest): string | null => {
  const header = request.headers.authorization
  if (header) {
    const [scheme, token] = header.split(' ')
    if (scheme === 'Bearer' && token) return token
  }

  if (request.headers.upgrade?.toLowerCase() === 'websocket') {
    const query = request.query as { token?: unknown } | undefined
    if (query && typeof query.token === 'string' && query.token) return query.token
  }

  return null
}

/** The live roles a UOA verdict grants, or null when it does not admit the selected team. */
const uoaRolesOf = (decision: HumanAuthorityDecision, selectedTeamId: string) => {
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa') return null
  const role = mapUoaMemberRole(decision.entitlements.organizationRole)
  return role && decision.entitlements.teamIds.includes(selectedTeamId)
    ? { role, teamRoles: { ...decision.entitlements.teamRoles } } : null
}

/**
 * Admits one human API request. The dependency boundary keeps token parsing,
 * revocation, local membership, and UOA's live proof together without making
 * server construction or route tests boot a Fastify application.
 *
 * Token verification, the token version, session revocation and the active
 * refresh family are local and checked on every request, so logout and
 * deactivation take effect at once. The UOA verdict is the human admission's
 * bounded decision: one assurance validation and one `/org/me` per identity
 * per recheck window (UOA's own deadline, never more than sixty seconds), and
 * the same `/org/me` answer serves the roles, the selected-team check and Me.
 */
export const createRequestAdmission = (deps: RequestAdmissionDependencies) => {
  const authorize = deps.authorizeUoaRequest ?? authorizeUoaRequest

  const admit = async (
    request: FastifyRequest,
    reply: FastifyReply | null,
  ): Promise<AuthenticatedRequestState | null> => {
    const reject = (status: number, code: string, message: string): null => {
      if (reply) sendApiError(reply, status, code, message)
      return null
    }
    const unavailable = () => reject(503, 'UOA_AUTHORIZATION_UNAVAILABLE',
      'UnlikeOtherAI could not verify your access. Please retry.')
    const revoked = () => reject(403, 'UOA_ACCESS_REVOKED',
      'Sign in with UnlikeOtherAI to verify your current access.')
    const token = deps.getAuthorizationToken(request)
    if (!token) return reject(401, 'AUTH_REQUIRED', 'Missing or invalid authorization header')

    const verification = (await verifySessionToken(token, deps.authSecret))
    if (!verification.ok) return reject(401, verification.code, verification.message)
    const { claims } = verification

    const user = await deps.prisma.user.findUnique({
      where: { id: claims.sub },
    })
    if (!user) return reject(401, 'USER_NOT_FOUND', 'User no longer exists')

    if (isSessionTokenRevoked(claims, user.tokenVersion)) {
      return reject(401, 'TOKEN_REVOKED', 'Session has been revoked')
    }
    if (await deps.isSessionRevokedById(claims.sid)) {
      return reject(401, 'TOKEN_REVOKED', 'Session has been revoked')
    }
    if (!(await hasActiveUserSession(deps.prisma, claims.sub, claims.sid))) {
      return reject(401, 'TOKEN_REVOKED', 'Session has been revoked')
    }

    const organization = await deps.prisma.organization.findUnique({
      where: { id: claims.org }, select: { externalOrgId: true },
    })
    if (!organization) return reject(403, 'NOT_A_MEMBER', 'This organisation is no longer available.')
    let localRole: string | undefined
    if (organization.externalOrgId) {
      const identity = claims.uoaIdentity
      if (claims.providerType !== 'uoa' || !identity?.assuranceCredentialId
        || !user.uoaSub || identity.subject !== user.uoaSub
        || identity.organizationId !== organization.externalOrgId) {
        return revoked()
      }
      const selected = await deps.prisma.team.findFirst({ where: { id: claims.team,
        project: { organizationId: claims.org }, externalOrgId: identity.organizationId,
        externalTeamId: identity.teamId, systemManaged: false }, select: { id: true } })
      if (!selected) return reject(403, 'UOA_SELECTED_TEAM_REQUIRED',
        'Renew your session to verify your current team access.')
    } else {
      // Local installs retain their local membership/deactivation policy; UOA subjects cannot cross into it.
      if (user.uoaSub || claims.uoaIdentity || claims.providerType === 'uoa') return revoked()
      const membership = await deps.prisma.organizationMember.findUnique({ where: { organizationId_userId: {
        organizationId: claims.org, userId: claims.sub,
      } }, select: { role: true, deactivatedAt: true } })
      if (membership?.deactivatedAt) return reject(403, 'ACCOUNT_DEACTIVATED',
        'Your access to this organisation has been deactivated')
      localRole = membership?.role ?? undefined
    }

    let actorContext = createActorContextFromClaims(claims)
    const organizationAuthority = Boolean(organization.externalOrgId
      && request.routeOptions.config.sessionAuthority === 'organization')
    // The selected-team actor carrying the prepared verdict whose `/org/me` answer Me may adopt.
    let verdictActor: AuthorizedActionContext | undefined
    let selectedTeamAdmitted = true
    if (localRole) actorContext.actor.roles = [localRole]
    if (organization.externalOrgId && !organizationAuthority) {
      if (!deps.humanAuthority) return unavailable()
      const prepared = await prepareActorHumanAuthority(deps.humanAuthority, actorContext)
      if (prepared.decision.status === 'unavailable') return unavailable()
      if (!prepared.actorContext) return revoked()
      const roles = uoaRolesOf(prepared.decision, claims.team)
      if (!roles) return reject(403, 'UOA_SELECTED_TEAM_REQUIRED',
        'Renew your session to verify your current team access.')
      actorContext = prepared.actorContext
      actorContext.actor.roles = [roles.role]
      actorContext.actionContext.uoaTeamRoles = roles.teamRoles
      verdictActor = actorContext
      if (request.routeOptions.config.reuseUoaRead === true && !request.headers.upgrade
        && (request.method === 'GET' || request.method === 'HEAD')) {
        adoptActorHumanOrgMe(actorContext, beginRequestUoaRead(actorContext))
      }
    } else if (organization.externalOrgId) {
      // An admitted selected team is an organisation verdict too; only when the bounded selected-team
      // verdict does not admit it does the organisation's own live role decide.
      const prepared = deps.humanAuthority
        ? await prepareActorHumanAuthority(deps.humanAuthority, actorContext) : undefined
      const roles = prepared?.actorContext ? uoaRolesOf(prepared.decision, claims.team) : null
      if (roles) {
        verdictActor = prepared!.actorContext
        actorContext.actor.roles = [roles.role]
        actorContext.actionContext.uoaTeamRoles = roles.teamRoles
      } else {
        const authorization = await authorize(organization.externalOrgId, claims.uoaIdentity, {})
        if (authorization.status === 'unavailable') return unavailable()
        if (authorization.status === 'forbidden') return revoked()
        selectedTeamAdmitted = await admitsUoaSelectedTeam(deps.prisma, {
          organizationId: claims.org, externalOrganizationId: organization.externalOrgId, teamId: claims.team,
        }, authorization)
        actorContext.actor.roles = [authorization.role]
        actorContext.actionContext.uoaTeamRoles = authorization.teamRoles ?? {}
      }
      actorContext.tenant = { organizationId: actorContext.tenant.organizationId }
    }
    request.actorContext = actorContext

    let me: Promise<MeResponse> | undefined
    const readMe = () => (me ??= buildAdmittedMe({
      prisma: deps.prisma, config: deps.config, uoaReadDeps: deps.uoaDirectoryRefreshDeps,
      user, claims, actorContext, verdictActor, bound: Boolean(organization.externalOrgId),
    }))
    const state = { actorContext, claims, user, readMe }
    return organizationAuthority
      ? { ...state, authority: 'organization', selectedTeamAdmitted }
      : { ...state, authority: 'selected-team' }
  }

  return async (
    request: FastifyRequest,
    reply: FastifyReply | null,
  ): Promise<AuthenticatedRequestState | null> => {
    const startedAt = performance.now()
    try {
      return await admit(request, reply)
    } finally {
      recordRequestTiming('admission', startedAt)
    }
  }
}

import type { FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient, User } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  createUoaOrgMeRequestScope,
  prepareActorHumanAuthority,
  retireUoaOrgMeRequestScope,
  type HumanAuthorityAdmission,
} from '@nessie/runtime'

import { readTeamInterface } from '@nessie/team-admin'

import { appOfClaims, appsArePartitioned, sessionSignedInHere } from '../lib/app-interface.js'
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
import { attachRequestUoaRead } from './request-uoa-read.js'
import { mapUoaMemberRole } from './uoa-roles.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'

export type AuthenticatedRequestState = {
  actorContext: AuthorizedActionContext
  claims: SessionTokenClaims
  user: User
} & (
  | { authority: 'selected-team' }
  | {
      authority: 'organization'
      selectedTeamAdmitted: boolean
      /**
       * The session's selected team belongs to the other app (its interface is
       * not the session's), so the session has no team in its app: it is
       * admitted to organisation routes only, with no selected team
       * (docs/standards/team-hosts.md, "Two apps, one sign-in").
       */
      selectedTeamOutsideApp?: true
    }
)

type RequestAdmissionDependencies = {
  authSecret: string
  getAuthorizationToken: (request: FastifyRequest) => string | null
  isSessionRevokedById: (sessionId: string) => Promise<boolean>
  prisma: PrismaClient
  authorizeUoaRequest?: typeof authorizeUoaRequest
  humanAuthority?: HumanAuthorityAdmission
}

type Refusal = { ok: false; status: number; code: string; message: string }
const UOA_UNAVAILABLE: Refusal = { ok: false, status: 503, code: 'UOA_AUTHORIZATION_UNAVAILABLE',
  message: 'UnlikeOtherAI could not verify your access. Please retry.' }
const UOA_REVOKED: Refusal = { ok: false, status: 403, code: 'UOA_ACCESS_REVOKED',
  message: 'Sign in with UnlikeOtherAI to verify your current access.' }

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

/**
 * A UOA-bound selected team is admitted by one human-authority decision, which
 * also supplies the live organisation role, team roles and team membership.
 *
 * A read (`reusable`: GET/HEAD without an Upgrade) may rely on a decision this
 * instance already holds until UOA's own `recheck_by`, at most sixty seconds,
 * so a person UOA revoked can keep reading for that long. Every other request
 * asks UOA afresh, as do grants elsewhere. Local revocation never waits: the
 * session, token version and encrypted custody row are checked on every
 * request, and a UOA revocation signal drops the reusable decisions.
 *
 * A read's scope captures the admission's own `/org/me` answer when it had to
 * ask, and is handed to the admitted actor so the handler's reads share it.
 */
const admitUoaSelectedTeam = async (
  humanAuthority: HumanAuthorityAdmission, actor: AuthorizedActionContext, reusable: boolean,
): Promise<{ ok: true; actorContext: AuthorizedActionContext } | Refusal> => {
  const uoaReadScope = reusable ? createUoaOrgMeRequestScope() : undefined
  let attached = false
  try {
    const prepared = await prepareActorHumanAuthority(humanAuthority, actor, { fresh: !reusable, uoaReadScope })
    if (prepared.decision.status === 'unavailable') return UOA_UNAVAILABLE
    const entitlements = prepared.decision.status === 'allowed' ? prepared.decision.entitlements : undefined
    const role = entitlements?.kind === 'uoa' ? mapUoaMemberRole(entitlements.organizationRole) : null
    if (!prepared.actorContext || entitlements?.kind !== 'uoa' || !role) return UOA_REVOKED
    const actorContext = prepared.actorContext
    actorContext.actor.roles = [role]
    actorContext.actionContext.uoaTeamRoles = { ...entitlements.teamRoles }
    if (uoaReadScope) attachRequestUoaRead(actorContext, uoaReadScope)
    attached = true
    return { ok: true, actorContext }
  } finally {
    if (uoaReadScope && !attached) retireUoaOrgMeRequestScope(uoaReadScope)
  }
}

/**
 * Admits one human API request. The dependency boundary keeps token parsing,
 * revocation, local membership, and UOA's live proof together without making
 * server construction or route tests boot a Fastify application.
 */
export const createRequestAdmission = (deps: RequestAdmissionDependencies) => {
  const authorize = deps.authorizeUoaRequest ?? authorizeUoaRequest

  return async (
    request: FastifyRequest,
    reply: FastifyReply | null,
  ): Promise<AuthenticatedRequestState | null> => {
    const reject = (status: number, code: string, message: string): null => {
      if (reply) sendApiError(reply, status, code, message)
      return null
    }
    const token = deps.getAuthorizationToken(request)
    if (!token) return reject(401, 'AUTH_REQUIRED', 'Missing or invalid authorization header')

    const verification = (await verifySessionToken(token, deps.authSecret))
    if (!verification.ok) return reject(401, verification.code, verification.message)

    // A session belongs to one app, and at the other app's address it is not
    // signed in: refused as a missing sign-in is, before anything is read.
    const { claims } = verification
    const sessionApp = appOfClaims(claims)
    if (!sessionSignedInHere(sessionApp, request)) {
      return reject(401, 'AUTH_REQUIRED', 'Missing or invalid authorization header')
    }

    // The local checks are independent reads of the verified claims, so they share one round trip.
    // Their refusals are still decided in this order: person, token version, session, organisation, team.
    const identity = claims.uoaIdentity
    const [user, sessionRevoked, sessionActive, organization, selected, teamInterface] = await Promise.all([
      deps.prisma.user.findUnique({ where: { id: claims.sub } }),
      deps.isSessionRevokedById(claims.sid),
      hasActiveUserSession(deps.prisma, claims.sub, claims.sid),
      deps.prisma.organization.findUnique({ where: { id: claims.org }, select: { externalOrgId: true } }),
      identity ? deps.prisma.team.findFirst({ where: { id: claims.team,
        project: { organizationId: claims.org }, externalOrgId: identity.organizationId,
        externalTeamId: identity.teamId, systemManaged: false }, select: { id: true } }) : null,
      appsArePartitioned() ? readTeamInterface(deps.prisma, claims.team) : null,
    ])
    if (!user) return reject(401, 'USER_NOT_FOUND', 'User no longer exists')

    if (isSessionTokenRevoked(claims, user.tokenVersion)) {
      return reject(401, 'TOKEN_REVOKED', 'Session has been revoked')
    }
    if (sessionRevoked) {
      return reject(401, 'TOKEN_REVOKED', 'Session has been revoked')
    }
    if (!sessionActive) {
      return reject(401, 'TOKEN_REVOKED', 'Session has been revoked')
    }

    if (!organization) return reject(403, 'NOT_A_MEMBER', 'This organisation is no longer available.')
    let localRole: string | undefined
    if (organization.externalOrgId) {
      if (claims.providerType !== 'uoa' || !identity?.assuranceCredentialId
        || !user.uoaSub || identity.subject !== user.uoaSub
        || identity.organizationId !== organization.externalOrgId) {
        return reject(403, 'UOA_ACCESS_REVOKED', 'Sign in with UnlikeOtherAI to verify your current access.')
      }
      if (!selected && request.routeOptions.config.sessionAuthority !== 'billing') return reject(403, 'UOA_SELECTED_TEAM_REQUIRED',
        'Renew your session to verify your current team access.')
    } else {
      // Local installs retain their local membership/deactivation policy; UOA subjects cannot cross into it.
      if (user.uoaSub || verification.claims.uoaIdentity || verification.claims.providerType === 'uoa') {
        return reject(403, 'UOA_ACCESS_REVOKED', 'Sign in with UnlikeOtherAI to verify your current access.')
      }
      const membership = await deps.prisma.organizationMember.findUnique({ where: { organizationId_userId: {
        organizationId: verification.claims.org, userId: verification.claims.sub,
      } }, select: { role: true, deactivatedAt: true } })
      if (!membership?.role) return reject(403, 'NOT_A_MEMBER', 'Your access to this organisation is not active.')
      if (membership.deactivatedAt) return reject(403, 'ACCOUNT_DEACTIVATED',
        'Your access to this organisation has been deactivated')
      localRole = membership.role
    }

    // The selected team is checked before every other arm, and a team of the
    // other app is not this session's: a route answers as for a team the
    // person is not in, except the few that let it find or make a team of its
    // app (`withoutAppTeam`), which run with no selected team.
    const outsideApp = teamInterface !== null && teamInterface !== sessionApp
    if (outsideApp) {
      if (request.routeOptions.config.sessionAuthority !== 'organization' || !request.routeOptions.config.withoutAppTeam) {
        return organization.externalOrgId
          ? reject(403, 'UOA_SELECTED_TEAM_REQUIRED', 'Renew your session to verify your current team access.')
          : reject(403, 'NOT_A_MEMBER', 'Your access to this team is not active.')
      }
      const actorContext = createActorContextFromClaims(verification.claims)
      actorContext.tenant = { organizationId: actorContext.tenant.organizationId }
      if (localRole) actorContext.actor.roles = [localRole]
      if (organization.externalOrgId) {
        const authorization = await authorize(organization.externalOrgId, verification.claims.uoaIdentity)
        if (authorization.status === 'unavailable') {
          return reject(UOA_UNAVAILABLE.status, UOA_UNAVAILABLE.code, UOA_UNAVAILABLE.message)
        }
        if (authorization.status === 'forbidden') return reject(UOA_REVOKED.status, UOA_REVOKED.code, UOA_REVOKED.message)
        actorContext.actor.roles = [authorization.role]
        actorContext.actionContext.uoaTeamRoles = authorization.teamRoles ?? {}
      }
      request.actorContext = actorContext
      request.sessionApp = sessionApp
      return { authority: 'organization', actorContext, claims: verification.claims, user,
        selectedTeamAdmitted: false, selectedTeamOutsideApp: true }
    }

    let actorContext = createActorContextFromClaims(verification.claims)
    if (localRole) actorContext.actor.roles = [localRole]
    const billingAuthority = request.routeOptions.config.sessionAuthority === 'billing'
    const organizationAuthority = Boolean(organization.externalOrgId
      && (request.routeOptions.config.sessionAuthority === 'organization' || billingAuthority))
    let selectedTeamAdmitted = true
    if (organization.externalOrgId && organizationAuthority) {
      const selectedTenant = actorContext.tenant
      // Organisation-only recovery: no selected-team carrier and no reusable read scope.
      actorContext.tenant = { organizationId: actorContext.tenant.organizationId }
      const authorization = await authorize(organization.externalOrgId, verification.claims.uoaIdentity)
      if (authorization.status === 'unavailable') {
        return reject(UOA_UNAVAILABLE.status, UOA_UNAVAILABLE.code, UOA_UNAVAILABLE.message)
      }
      if (authorization.status === 'forbidden') {
        return reject(UOA_REVOKED.status, UOA_REVOKED.code, UOA_REVOKED.message)
      }
      selectedTeamAdmitted = await admitsUoaSelectedTeam(deps.prisma, {
        organizationId: verification.claims.org, externalOrganizationId: organization.externalOrgId,
        teamId: verification.claims.team,
      }, authorization)
      // Financial requests may retain an admitted actor team, never a project.
      // Without one, only UOA's explicit org-manager financial branch can admit money.
      if (billingAuthority && selectedTeamAdmitted && selectedTenant.teamId) {
        actorContext.tenant = { organizationId: selectedTenant.organizationId, teamId: selectedTenant.teamId }
      }
      actorContext.actor.roles = [authorization.role]
      actorContext.actionContext.uoaTeamRoles = authorization.teamRoles ?? {}
    } else if (organization.externalOrgId) {
      if (!deps.humanAuthority) return reject(UOA_UNAVAILABLE.status, UOA_UNAVAILABLE.code, UOA_UNAVAILABLE.message)
      const admitted = await admitUoaSelectedTeam(deps.humanAuthority, actorContext,
        !request.headers.upgrade && (request.method === 'GET' || request.method === 'HEAD'))
      if (!admitted.ok) return reject(admitted.status, admitted.code, admitted.message)
      actorContext = admitted.actorContext
    } else if (deps.humanAuthority && actorContext.tenant.teamId) {
      // Local handlers consume the same request-owned receipt as UOA handlers.
      // Membership is checked again when a handler uses it under its write lock.
      const prepared = await prepareActorHumanAuthority(deps.humanAuthority, actorContext)
      if (prepared.decision.status === 'unavailable') return reject(503, 'AUTHORIZATION_UNAVAILABLE',
        'Your team access could not be verified. Please retry.')
      if (!prepared.actorContext && request.routeOptions.config.sessionAuthority !== 'organization') {
        return reject(403, 'NOT_A_MEMBER', 'Your access to this team is not active.')
      }
      // A live local org member can still choose/recover a team after their old
      // team disappears. Org-only recovery never manufactures a team receipt.
      if (prepared.actorContext) actorContext = prepared.actorContext
    }
    request.actorContext = actorContext
    request.sessionApp = sessionApp

    return organizationAuthority
      ? { authority: 'organization', actorContext, claims: verification.claims, user, selectedTeamAdmitted }
      : { authority: 'selected-team', actorContext, claims: verification.claims, user }
  }
}

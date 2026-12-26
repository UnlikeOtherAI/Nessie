import type { FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient, User } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  checkUoaCustody,
  createUoaOrgMeRequestScope,
  prepareActorHumanAuthority,
  retireUoaOrgMeRequestScope,
  type HumanAuthorityAdmission,
  type HumanAuthorityPrefetched,
} from '@nessie/runtime'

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
  createHeldUoaRequestAuthorization,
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
  | { authority: 'organization'; selectedTeamAdmitted: boolean }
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
 * Authenticated WebSocket routes where browsers cannot send an Authorization
 * header on upgrade and therefore supply `?token=`. Ordinary HTTP routes and
 * non-allowlisted paths never accept credentials in the URL query string.
 */
export const WEBSOCKET_QUERY_TOKEN_ROUTES = new Set<string>([
  '/api/v1/messaging/activity',
  '/api/v1/executors/browser-sessions/:sessionId/canvas',
  '/api/v1/integrations/deeptest/projects/:projectId/ws',
  '/api/v1/messaging/voice/sessions/:sessionId/stream',
])

export const isWebsocketQueryTokenRoute = (request: FastifyRequest): boolean =>
  request.headers.upgrade?.toLowerCase() === 'websocket'
  && WEBSOCKET_QUERY_TOKEN_ROUTES.has(request.routeOptions.url ?? '')

/**
 * Reads a bearer from the normal header, or from a WebSocket upgrade query
 * on explicitly allowlisted WebSocket routes where browsers cannot set headers.
 */
export const getAuthorizationToken = (request: FastifyRequest): string | null => {
  const header = request.headers.authorization
  if (header) {
    const [scheme, token] = header.split(' ')
    if (scheme === 'Bearer' && token) return token
  }

  if (isWebsocketQueryTokenRoute(request)) {
    const query = request.query as { token?: unknown } | undefined
    if (query && typeof query.token === 'string' && query.token) return query.token
  }

  return null
}

/**
 * A UOA-bound selected team is admitted by one human-authority decision, which
 * also supplies the live organisation role, team roles and team membership.
 *
 * A read (`reusable`: see `reusableRequest`) may rely on a decision this
 * instance already holds until UOA's own `recheck_by`, at most thirty minutes.
 * Every other request asks UOA afresh, as do grants elsewhere. Local revocation
 * never waits: the session, token version and encrypted custody row are checked
 * on every request, and a UOA change signal (a revocation or a directory event,
 * broadcast to every process) drops the reusable decisions.
 *
 * A read's scope captures the admission's own `/org/me` answer when it had to
 * ask, and is handed to the admitted actor so the handler's reads share it.
 */
const admitUoaSelectedTeam = async (
  humanAuthority: HumanAuthorityAdmission, actor: AuthorizedActionContext, reusable: boolean,
  prefetched?: HumanAuthorityPrefetched,
): Promise<{ ok: true; actorContext: AuthorizedActionContext } | Refusal> => {
  const uoaReadScope = reusable ? createUoaOrgMeRequestScope() : undefined
  let attached = false
  try {
    const prepared = await prepareActorHumanAuthority(humanAuthority, actor, {
      fresh: !reusable,
      uoaReadScope,
      ...(prefetched ? { prefetched } : {}),
    })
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
 * A read (GET/HEAD without an Upgrade), or a route that only records the
 * caller's own presence (`presenceOnly`), may rely on a held UOA
 * decision. Every other request asks UOA afresh.
 */
const reusableRequest = (request: FastifyRequest): boolean =>
  !request.headers.upgrade && (request.method === 'GET' || request.method === 'HEAD'
    || request.routeOptions.config?.presenceOnly === true)

/**
 * Admits one human API request. The dependency boundary keeps token parsing,
 * revocation, local membership, and UOA's live proof together without making
 * server construction or route tests boot a Fastify application.
 */
export const createRequestAdmission = (deps: RequestAdmissionDependencies) => {
  const authorize = deps.authorizeUoaRequest ?? authorizeUoaRequest
  // A read may rely on an allowed organisation answer for up to thirty minutes; a write asks afresh.
  const authorizeRead = createHeldUoaRequestAuthorization(authorize)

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

    // The local checks are independent reads of the verified claims, so they share one round trip.
    // Their refusals are still decided in this order: person, token version, session, organisation, team.
    const { claims } = verification
    const identity = claims.uoaIdentity
    const [user, sessionRevoked, sessionActive, organization, selected, localMembership] = await Promise.all([
      deps.prisma.user.findUnique({ where: { id: claims.sub } }),
      deps.isSessionRevokedById(claims.sid),
      hasActiveUserSession(deps.prisma, claims.sub, claims.sid),
      deps.prisma.organization.findUnique({ where: { id: claims.org }, select: { externalOrgId: true } }),
      identity
        ? deps.prisma.team.findFirst({ where: { id: claims.team,
            project: { organizationId: claims.org }, externalOrgId: identity.organizationId,
            externalTeamId: identity.teamId, systemManaged: false },
            select: { id: true, externalOrgId: true, externalTeamId: true, systemManaged: true } })
        : (deps.humanAuthority && claims.team
            ? deps.prisma.team.findFirst({ where: { id: claims.team, project: { organizationId: claims.org } },
                select: { externalOrgId: true, externalTeamId: true, systemManaged: true } })
            : null),
      !identity
        ? deps.prisma.organizationMember.findUnique({ where: { organizationId_userId: {
            organizationId: claims.org, userId: claims.sub,
          } }, select: { role: true, deactivatedAt: true } })
        : null,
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
      const membership = localMembership
      if (!membership?.role) return reject(403, 'NOT_A_MEMBER', 'Your access to this organisation is not active.')
      if (membership.deactivatedAt) return reject(403, 'ACCOUNT_DEACTIVATED',
        'Your access to this organisation has been deactivated')
      localRole = membership.role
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
      const reuseAuthorization = !billingAuthority && reusableRequest(request)
      if (
        reuseAuthorization
        && identity?.assuranceCredentialId
        && identity.tokenVersion !== null
        && deps.humanAuthority?.assuranceResolver
      ) {
        const custody = await checkUoaCustody({
          assuranceCredentialId: identity.assuranceCredentialId,
          organizationId: identity.organizationId,
          subject: identity.subject,
          teamId: identity.teamId,
          tokenVersion: identity.tokenVersion,
        }, deps.humanAuthority.assuranceResolver)
        if (!custody.ok) {
          return custody.decision.status === 'unavailable'
            ? reject(UOA_UNAVAILABLE.status, UOA_UNAVAILABLE.code, UOA_UNAVAILABLE.message)
            : reject(UOA_REVOKED.status, UOA_REVOKED.code, UOA_REVOKED.message)
        }
      }
      const authorization = await (reuseAuthorization ? authorizeRead : authorize)(
        organization.externalOrgId, verification.claims.uoaIdentity)
      if (authorization.status === 'unavailable') {
        return reject(UOA_UNAVAILABLE.status, UOA_UNAVAILABLE.code, UOA_UNAVAILABLE.message)
      }
      if (authorization.status === 'forbidden') {
        return reject(UOA_REVOKED.status, UOA_REVOKED.code, UOA_REVOKED.message)
      }
      selectedTeamAdmitted = await admitsUoaSelectedTeam(deps.prisma, {
        organizationId: verification.claims.org, externalOrganizationId: organization.externalOrgId,
        teamId: verification.claims.team, userId: user.id,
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
      const prefetchedTeam = selected && identity
        ? {
            externalOrgId: selected.externalOrgId ?? identity.organizationId,
            externalTeamId: selected.externalTeamId ?? identity.teamId,
            systemManaged: selected.systemManaged ?? false,
          }
        : null
      const admitted = await admitUoaSelectedTeam(deps.humanAuthority, actorContext, reusableRequest(request), {
        organization,
        principal: { uoaSub: user.uoaSub },
        team: prefetchedTeam,
      })
      if (!admitted.ok) return reject(admitted.status, admitted.code, admitted.message)
      actorContext = admitted.actorContext
    } else if (deps.humanAuthority && actorContext.tenant.teamId) {
      // Local handlers consume the same request-owned receipt as UOA handlers.
      // Membership is checked again when a handler uses it under its write lock.
      const prepared = await prepareActorHumanAuthority(deps.humanAuthority, actorContext, {
        prefetched: {
          organization,
          principal: { uoaSub: user.uoaSub },
          team: selected,
          localActiveMember: true,
        },
      })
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

    return organizationAuthority
      ? { authority: 'organization', actorContext, claims: verification.claims, user, selectedTeamAdmitted }
      : { authority: 'selected-team', actorContext, claims: verification.claims, user }
  }
}

import type { FastifyReply, FastifyRequest } from 'fastify'
import { Prisma, type PrismaClient, type User } from '@prisma/client'
import type { AuthorizedActionContext, TeamSectionPolicy } from '@nessie/schemas'
import { buildTeamSectionPolicy, type TeamSectionRuleRow } from '@nessie/db'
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
import { attachRequestAdmissionFacts } from './request-admission-cache.js'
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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type SingleSqlAdmissionRow = {
  user_id: string | null
  user_email: string | null
  user_uoa_sub: string | null
  user_display_name: string | null
  user_password_hash: string | null
  user_avatar_url: string | null
  user_avatar_attachment_id: string | null
  user_pronouns: string | null
  user_super_admin: boolean | null
  user_safeguarding_reviewer: boolean | null
  user_mcp_access_inheritance_enabled: boolean | null
  user_token_version: number | null
  user_preferences: Prisma.JsonValue
  user_created_at: Date | null
  user_updated_at: Date | null
  session_active: boolean
  org_found: boolean
  org_external_id: string | null
  team_id: string | null
  team_external_org_id: string | null
  team_external_team_id: string | null
  team_system_managed: boolean | null
  member_role: string | null
  member_deactivated_at: Date | null
  is_guest: boolean
  section_rules: TeamSectionRuleRow[] | null
}

type LocalAdmissionSnapshot = {
  user: User | null
  sessionActive: boolean
  organization: { externalOrgId: string | null } | null
  selected: { id?: string; externalOrgId: string | null; externalTeamId: string | null; systemManaged: boolean } | null
  localMembership: { role: string | null; deactivatedAt: Date | null } | null
  isGuest?: boolean
  teamSectionPolicy?: TeamSectionPolicy
}

const canUseSingleSqlAdmission = (prisma: PrismaClient, claims: SessionTokenClaims): boolean =>
  typeof prisma.$queryRaw === 'function'
  && typeof (prisma as { $executeRawUnsafe?: unknown }).$executeRawUnsafe === 'function'
  && UUID_PATTERN.test(claims.sub)
  && UUID_PATTERN.test(claims.sid)
  && UUID_PATTERN.test(claims.org)
  && UUID_PATTERN.test(claims.team)

const loadLocalAdmissionSnapshot = async (
  deps: RequestAdmissionDependencies,
  claims: SessionTokenClaims,
): Promise<LocalAdmissionSnapshot> => {
  const identity = claims.uoaIdentity
  if (canUseSingleSqlAdmission(deps.prisma, claims)) {
    const teamJoin = identity
      ? Prisma.sql`
          LEFT JOIN teams t ON t.id = ${claims.team}::uuid
            AND t.external_org_id = ${identity.organizationId}
            AND t.external_team_id = ${identity.teamId}
            AND t.system_managed = false
            AND EXISTS (SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.organization_id = ${claims.org}::uuid)
        `
      : Prisma.sql`
          LEFT JOIN teams t ON t.id = ${claims.team}::uuid
            AND EXISTS (SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.organization_id = ${claims.org}::uuid)
        `
    const rows = await deps.prisma.$queryRaw<SingleSqlAdmissionRow[]>(Prisma.sql`
      SELECT
        u.id AS user_id,
        u.email AS user_email,
        u.uoa_sub AS user_uoa_sub,
        u.display_name AS user_display_name,
        u.password_hash AS user_password_hash,
        u.avatar_url AS user_avatar_url,
        u.avatar_attachment_id AS user_avatar_attachment_id,
        u.pronouns AS user_pronouns,
        u.super_admin AS user_super_admin,
        u.safeguarding_reviewer AS user_safeguarding_reviewer,
        u.mcp_access_inheritance_enabled AS user_mcp_access_inheritance_enabled,
        u.token_version AS user_token_version,
        u.preferences AS user_preferences,
        u.created_at AS user_created_at,
        u.updated_at AS user_updated_at,
        EXISTS (
          SELECT 1 FROM refresh_tokens rt
          WHERE rt.user_id = ${claims.sub}::uuid
            AND rt.session_id = ${claims.sid}::uuid
            AND rt.revoked_at IS NULL
            AND rt.expires_at > NOW()
        ) AS session_active,
        (o.id IS NOT NULL) AS org_found,
        o.external_org_id AS org_external_id,
        t.id AS team_id,
        t.external_org_id AS team_external_org_id,
        t.external_team_id AS team_external_team_id,
        t.system_managed AS team_system_managed,
        om.role AS member_role,
        om.deactivated_at AS member_deactivated_at,
        EXISTS (
          SELECT 1 FROM guest_setups gs
          WHERE gs.team_id = ${claims.team}::uuid AND gs.user_id = ${claims.sub}::uuid
        ) AS is_guest,
        (
          SELECT COALESCE(
            json_agg(json_build_object('section', tsr.section, 'subject', tsr.subject, 'allowed', tsr.allowed)),
            '[]'::json
          )
          FROM team_section_rules tsr
          WHERE tsr.team_id = ${claims.team}::uuid AND tsr.subject IN ('', ${claims.sub})
        ) AS section_rules
      FROM (SELECT 1) AS _probe
      LEFT JOIN users u ON u.id = ${claims.sub}::uuid
      LEFT JOIN organizations o ON o.id = ${claims.org}::uuid
      ${teamJoin}
      LEFT JOIN organization_members om
        ON om.organization_id = ${claims.org}::uuid AND om.user_id = ${claims.sub}::uuid
    `)
    const row = rows[0]
    if (row && typeof row.org_found === 'boolean') {
      const user: User | null = row.user_id
        ? {
            id: row.user_id,
            email: row.user_email,
            uoaSub: row.user_uoa_sub,
            displayName: row.user_display_name,
            passwordHash: row.user_password_hash,
            avatarUrl: row.user_avatar_url,
            avatarAttachmentId: row.user_avatar_attachment_id,
            pronouns: row.user_pronouns,
            superAdmin: Boolean(row.user_super_admin),
            safeguardingReviewer: Boolean(row.user_safeguarding_reviewer),
            mcpAccessInheritanceEnabled: Boolean(row.user_mcp_access_inheritance_enabled),
            tokenVersion: row.user_token_version ?? 0,
            preferences: row.user_preferences ?? null,
            createdAt: row.user_created_at instanceof Date ? row.user_created_at : new Date(row.user_created_at!),
            updatedAt: row.user_updated_at instanceof Date ? row.user_updated_at : new Date(row.user_updated_at!),
          }
        : null
      const isGuest = Boolean(row.is_guest)
      const rules = Array.isArray(row.section_rules) ? row.section_rules : []
      return {
        user,
        sessionActive: Boolean(row.session_active),
        organization: row.org_found ? { externalOrgId: row.org_external_id } : null,
        selected: row.team_id
          ? {
              id: row.team_id,
              externalOrgId: row.team_external_org_id,
              externalTeamId: row.team_external_team_id,
              systemManaged: Boolean(row.team_system_managed),
            }
          : null,
        localMembership: !identity && (row.member_role !== null || row.member_deactivated_at !== null)
          ? { role: row.member_role, deactivatedAt: row.member_deactivated_at }
          : null,
        isGuest,
        teamSectionPolicy: buildTeamSectionPolicy(rules, isGuest),
      }
    }
  }
  const [user, sessionActive, organization, selected, localMembership] = await Promise.all([
    deps.prisma.user.findUnique({ where: { id: claims.sub } }),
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
  return { user, sessionActive, organization, selected, localMembership }
}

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
    const [snapshot, sessionRevoked] = await Promise.all([
      loadLocalAdmissionSnapshot(deps, claims),
      deps.isSessionRevokedById(claims.sid),
    ])
    const { user, sessionActive, organization, selected, localMembership } = snapshot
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
    if (snapshot.isGuest !== undefined && snapshot.teamSectionPolicy && actorContext.tenant.teamId === claims.team) {
      attachRequestAdmissionFacts(actorContext, {
        externalOrgId: organization.externalOrgId,
        isGuest: snapshot.isGuest,
        localRole,
        organizationId: claims.org,
        teamId: claims.team,
        teamSectionPolicy: snapshot.teamSectionPolicy,
        userId: user.id,
      })
    }
    request.actorContext = actorContext

    return organizationAuthority
      ? { authority: 'organization', actorContext, claims: verification.claims, user, selectedTeamAdmitted }
      : { authority: 'selected-team', actorContext, claims: verification.claims, user }
  }
}

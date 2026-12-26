import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import {
  isLockedAbove,
  isAdminAuthoredScopedSettingKey,
  isLocalInferenceEnabledValue,
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  lockExplanation,
  resolveScopedSetting,
  SCOPED_SETTING_ERROR_CODES,
  type SettingScope,
} from '@nessie/runtime'

import {
  AGENT_PAIRING_SETTING_KEY,
  AgentPairingSettingSchema,
  AUTOMATIC_MEMBERSHIP_SETTING_KEY,
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY,
  DocumentPublicLinksSettingSchema,
  isAdminRole,
  MODEL_HOSTING_REGIONS_SETTING_KEY,
  MODEL_LEVEL_ACCESS_SETTING_KEY,
  MODEL_RESIDENCY_SETTING_KEY,
  MODEL_TIERS_SETTING_KEY,
  AGENT_AVATAR_STYLE_SETTING_KEY,
  AgentAvatarStyleSchema,
  isPersonalOnlySettingKey,
  personalOnlySettingRefusal,
  ModelHostingRegionsSettingValueSchema,
  TEAM_INTERFACE_SETTING_KEY,
  MEMBER_SUPERVISION_SETTING_KEY,
  MEMBER_AGENT_RULES_SETTING_KEY,
  SUPERVISED_INVITATIONS_SETTING_KEY,
  SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY,
  THEME_CATALOG_KEY,
  TIME_ZONE_SETTING_KEY,
  timeZoneSettingRefusal,
} from '@nessie/schemas'

import {
  DEV_MODEL_CATALOG_SETTING_KEY,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
} from '@nessie/schemas/dev-model-preferences'
import {
  ResolvedSettingListSchema,
  WriteScopedSettingBodySchema,
} from '../contracts/scoped-settings.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isGuestActor } from '../lib/guest-api-access.js'
import {
  documentSharingSettingRefusal,
  isActiveScopedSettingMember,
  isTeamInOrganization,
  readScopedSettingViews,
  resolveMemberScopedTeamId,
  writeScopedSettingView,
} from '../services/scoped-setting-management.js'
import {
  resolveOrganizationAdministrationAccess,
  type OrganizationAdministrationAccess,
} from '../services/uoa-organization-administration.js'
import type { RouteDeps } from './types.js'
import type { UoaRosterDeps } from '../services/uoa-org-roster.js'

/**
 * Keys whose value is validated against something this generic route cannot
 * see, each written only through its own route. Reading them here stays
 * allowed — the gates below are the same — but a write would skip the check.
 */
const RESERVED_SETTING_WRITES: ReadonlyMap<string, string> = new Map([
  // A level must name a model the scope may use, read from the live catalogue.
  [MODEL_TIERS_SETTING_KEY, 'PUT /api/v1/inference/model-tiers/settings'],
  // A place must be one this installation has models for, a team's only while
  // its organisation's switch is off, and the switch locks both keys at once.
  [MODEL_RESIDENCY_SETTING_KEY, 'PUT /api/v1/inference/residency'],
  // A team may only make a level stricter, and one level must stay open.
  [MODEL_LEVEL_ACCESS_SETTING_KEY, 'PUT /api/v1/inference/level-access'],
  [THEME_CATALOG_KEY, '/api/v1/identity/themes'],
  // A team admin marks one member, never themselves or another admin, and the
  // change is audited (docs/standards/member-supervision.md).
  [MEMBER_SUPERVISION_SETTING_KEY, 'PUT /api/v1/identity/people/:userId/supervision'],
  // A team admin's invitation sent as supervised, applied when the person joins.
  [SUPERVISED_INVITATIONS_SETTING_KEY, 'POST /api/v1/identity/team/invitations'],
  // Guidance, agent hours and allowed agents: a team admin for an ordinary
  // member, audited (docs/standards/member-agent-rules.md).
  [MEMBER_AGENT_RULES_SETTING_KEY, '/api/v1/identity/people/:userId/guidance, …/agent-hours and …/allowed-agents'],
  [SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY, '/api/v1/identity/supervision/guidance'],
  // Dev model preferences carry row validation, optimistic concurrency and live model discovery.
  [DEV_MODEL_PREFERENCES_SETTING_KEY, 'PUT /api/v1/executors/dev/model-preferences'],
  [DEV_MODEL_CATALOG_SETTING_KEY, 'GET /api/v1/executors/dev/model-preferences'],
  // Automatic domain membership requires feature gating, UOA verification, and an audit event.
  [AUTOMATIC_MEMBERSHIP_SETTING_KEY, 'PUT /api/v1/identity/organization/automatic-membership'],
])

/**
 * Settings resolved across organisation → team → person.
 *
 * A caller asks for the level it is editing and gets back both the value in
 * force there and, when an ancestor has locked the key, which ancestor did —
 * so the surface can grey the control and say why instead of offering an edit
 * the write below would refuse.
 */

export const registerScopedSettingsRoutes = (
  app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  const { prisma, requireActorContext, requireUserActor } = deps

  /**
   * Who may write which level, mirroring the routes a person's buttons already
   * call: the organisation and its teams are owner-or-admin (matching the
   * organisation PATCH and the team settings route), and a personal setting is
   * the person's own.
   */
  const authorizeScope = async (
    reply: FastifyReply,
    input: {
      organizationId: string
      isOwnerOrAdmin: boolean
      scope: SettingScope
      selectedTeamId?: string | undefined
      teamId?: string | undefined
    },
  ): Promise<boolean> => {
    if (input.scope === 'user') return true
    if (!input.isOwnerOrAdmin) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Only owners and admins can change this setting.')
      return false
    }
    if (input.scope === 'team') {
      if (!input.teamId) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'A team setting needs a team.')
        return false
      }
      if (
        (input.selectedTeamId !== undefined && input.teamId !== input.selectedTeamId)
        || !(await isTeamInOrganization(prisma, input.organizationId, input.teamId))
      ) {
        // Indistinguishable from a team that does not exist.
        sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
        return false
      }
    }
    return true
  }

  const activeMembership = (organizationId: string, userId: string) =>
    prisma.organizationMember.findFirst({
      where: { organizationId, userId, deactivatedAt: null },
      select: { role: true },
    })

  const authorizeSettings = async (
    reply: FastifyReply,
    actorContext: NonNullable<ReturnType<typeof requireActorContext>>,
    keys: readonly string[],
    scope: SettingScope,
    teamId?: string | null,
  ): Promise<{ externalOrgId: string | null } | null> => {
    const { organizationId } = actorContext.tenant
    const userId = actorContext.actor.actorId
    if (isGuestActor(actorContext)) {
      const selectedTeamId = actorContext.tenant.teamId
      if (scope === 'user' && selectedTeamId && (!teamId || teamId === selectedTeamId)
        && keys.length > 0 && keys.every(key => isPersonalOnlySettingKey(key) || key === TIME_ZONE_SETTING_KEY)) {
        return { externalOrgId: actorContext.actionContext.uoaIdentity?.organizationId ?? null }
      }
      sendApiError(reply, 403, 'FORBIDDEN', 'Only personal settings are available here.')
      return null
    }
    if (keys.includes(DOCUMENT_PUBLIC_LINKS_SETTING_KEY) && scope !== 'organization' && scope !== 'team') {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Document links are set for the organisation or the selected team.')
      return null
    }
    if (keys.length === 1 && keys[0] === DOCUMENT_PUBLIC_LINKS_SETTING_KEY
      && (scope === 'organization' || scope === 'team')) {
      const refusal = await documentSharingSettingRefusal(prisma, actorContext, rosterDeps, scope, teamId)
      if (!refusal) return { externalOrgId: actorContext.actionContext.uoaIdentity?.organizationId ?? null }
      sendApiError(reply, refusal.status, refusal.code, refusal.error)
      return null
    }
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { externalOrgId: true },
    })
    if (!organization) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Organisation not found')
      return null
    }
    const isUoaBound = organization.externalOrgId !== null
    const hasAdminAuthoredKey = keys.some(isAdminAuthoredScopedSettingKey)
    const policyOnly = keys.length === 1 && hasAdminAuthoredKey && (scope === 'organization' || scope === 'team')
    const membership = policyOnly || isUoaBound ? null : await activeMembership(organizationId, userId)
    let adminAccess: OrganizationAdministrationAccess | null = null

    if (!policyOnly) {
      let isOwnerOrAdmin = false
      if (isUoaBound) {
        const uoaIdentity = actorContext.actionContext.uoaIdentity
        if (!uoaIdentity || uoaIdentity.organizationId !== organization.externalOrgId) {
          sendApiError(reply, 403, 'FORBIDDEN', 'Your access to this organisation is not active.')
          return null
        }
        if (scope !== 'user') {
          adminAccess = await resolveOrganizationAdministrationAccess({
            actorContext, localRole: null, organization,
          }, rosterDeps)
          if (adminAccess.status === 'unavailable') {
            sendApiError(reply, 503, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
              'UnlikeOtherAI could not confirm organisation administrator access. Try again shortly.')
            return null
          }
          isOwnerOrAdmin = adminAccess.status === 'allowed'
        }
      } else {
        if (!membership) {
          sendApiError(reply, 403, 'FORBIDDEN', 'Your access to this organisation is not active.')
          return null
        }
        isOwnerOrAdmin = isAdminRole(membership.role)
      }
      if (!await authorizeScope(reply, {
        isOwnerOrAdmin,
        organizationId,
        scope,
        selectedTeamId: actorContext.tenant.teamId,
        teamId: teamId ?? undefined,
      })) {
        return null
      }
    }
    if (!hasAdminAuthoredKey) return organization

    const localRole = isUoaBound ? null : membership ?? await activeMembership(organizationId, userId)
    const access = adminAccess ?? await resolveOrganizationAdministrationAccess({
      actorContext, localRole: localRole?.role ?? null, organization,
    }, rosterDeps)
    if (access.status === 'allowed') {
      if (scope === 'team' && (!teamId || teamId !== actorContext.tenant.teamId
        || !await isTeamInOrganization(prisma, organizationId, teamId))) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
        return null
      }
      return organization
    }
    if (access.status === 'unavailable') {
      sendApiError(reply, 503, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
        'UnlikeOtherAI could not confirm organisation administrator access. Try again shortly.')
      return null
    }
    sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED',
      'Organisation administrator access is required for this setting.')
    return null
  }

  app.get('/api/v1/workflows/settings/scoped', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const query = scalarQuery.parse(request.query)
    const keys = (query.keys ?? '').split(',').map((key) => key.trim()).filter(Boolean)
    if (keys.includes(THEME_CATALOG_KEY)) {
      sendApiError(reply, 403, 'RESERVED_SETTING', 'Read themes through /api/v1/identity/themes.')
      return reply
    }
    if (keys.includes(MEMBER_SUPERVISION_SETTING_KEY) || keys.includes(SUPERVISED_INVITATIONS_SETTING_KEY)) {
      // Its value names every team that supervises the person; each team's
      // answer is read through People, one team at a time.
      sendApiError(reply, 403, 'RESERVED_SETTING', "Read a member's supervision through /api/v1/identity/people.")
      return reply
    }
    if (keys.includes(MEMBER_AGENT_RULES_SETTING_KEY) || keys.includes(SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY)) {
      // The guidance text is for the agents and the team's admins; the member
      // it is for must never read it, so it is read only through People.
      sendApiError(reply, 403, 'RESERVED_SETTING', "Read a member's agent rules through /api/v1/identity/people.")
      return reply
    }
    if (keys.includes(DEV_MODEL_PREFERENCES_SETTING_KEY) || keys.includes(DEV_MODEL_CATALOG_SETTING_KEY)) {
      // Dev model preferences and their discovery cache are strictly selected-team scoped.
      sendApiError(reply, 403, 'RESERVED_SETTING',
        'Read Dev model preferences through /api/v1/executors/dev/model-preferences.')
      return reply
    }
    const scope = (query.scope ?? 'user') as SettingScope
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId

    // An administrator may inspect the effective decision for one selected
    // person, but only for the registered administrator-authored local
    // inference key.  Keeping the exception here (instead of teaching the
    // generic resolver an arbitrary user selector) preserves self-only reads
    // for every other personal setting.
    const targetedLocalInferenceRead = query.userId !== undefined
    if (targetedLocalInferenceRead && (
      scope !== 'user'
      || keys.length !== 1
      || keys[0] !== LOCAL_INFERENCE_ENABLED_SETTING_KEY
    )) {
      sendApiError(reply, 400, 'VALIDATION_ERROR',
        'A selected person is only supported for the Local Ollama personal setting.')
      return reply
    }

    const organization = await authorizeSettings(reply, actorContext, keys, scope, query.teamId)
    if (!organization) return reply

    let resolvedUserId = userId
    if (targetedLocalInferenceRead) {
      const targetUserId = z.string().uuid().safeParse(query.userId)
      if (!targetUserId.success) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'The selected member is invalid.')
        return reply
      }
      resolvedUserId = targetUserId.data
      const target = await isActiveScopedSettingMember(
        prisma, actorContext, organization, resolvedUserId, deps.uoaIdentityDirectory,
      )
      if (target === 'unavailable') {
        sendApiError(reply, 503, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
          'UnlikeOtherAI could not confirm organisation membership. Try again shortly.')
        return reply
      }
      if (target === 'missing') {
        sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
        return reply
      }
    }

    const teamId = scope === 'user'
      ? (isGuestActor(actorContext) ? actorContext.tenant.teamId ?? null
        : await resolveMemberScopedTeamId(prisma, actorContext, organization, resolvedUserId, query.teamId))
      : scope === 'organization' && keys.some(isAdminAuthoredScopedSettingKey) ? null : query.teamId ?? null

    const result = await readScopedSettingViews(prisma, {
      organizationId,
      teamId,
      userId: scope === 'user' ? resolvedUserId : null,
    }, keys, scope)
    return createApiResponse(ResolvedSettingListSchema.parse(result))
  })

  app.put('/api/v1/workflows/settings/scoped/:key', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { key } = routeParams(request.params, 'key')
    if (key === TEAM_INTERFACE_SETTING_KEY) {
      // Fixed when the team is created; no route changes it afterwards.
      sendApiError(reply, 400, 'SETTING_KEY_RESERVED', "A team's interface is set when the team is created.")
      return reply
    }
    const reservedRoute = RESERVED_SETTING_WRITES.get(key)
    if (reservedRoute) {
      sendApiError(reply, 400, 'SETTING_KEY_RESERVED',
        `This setting is written only through ${reservedRoute}, which validates it.`)
      return reply
    }
    const body = parseInput(WriteScopedSettingBodySchema, request.body, reply)
    if (!body) return reply
    // The hosting regions are a list of at most the three regions, each once;
    // the generic write would otherwise store any JSON under the key.
    if (key === MODEL_HOSTING_REGIONS_SETTING_KEY) {
      if (body.scope === 'user') {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'Hosting regions are set for the organisation or a team, not a person.')
        return reply
      }
      if (body.value !== null && body.value !== undefined
        && !ModelHostingRegionsSettingValueSchema.safeParse(body.value).success) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose from Europe, the United States and China, each at most once.')
        return reply
      }
    }

    // Agent portraits are drawn alike across a team, so the style has no
    // person level (docs/standards/agent-portraits.md).
    if (key === AGENT_AVATAR_STYLE_SETTING_KEY) {
      if (body.scope === 'user') {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'The portrait style is set for the organisation or a team, not a person.')
        return reply
      }
      if (body.value !== null && body.value !== undefined && !AgentAvatarStyleSchema.safeParse(body.value).success) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose a portrait style, or describe your own in at most 200 characters.')
        return reply
      }
    }

    // A personal-only setting is the person's alone: written at the personal
    // level, unlocked, as a value its schema accepts; a time zone is never
    // locked at any level (docs/standards/person-settings.md).
    const write = { key, scope: body.scope, locked: body.locked, value: body.value }
    const personalRefusal = personalOnlySettingRefusal(write) ?? timeZoneSettingRefusal(write)
    if (personalRefusal) {
      sendApiError(reply, 400, personalRefusal.reason === 'scope' ? 'SETTING_PERSONAL_ONLY' : 'VALIDATION_ERROR',
        personalRefusal.message)
      return reply
    }
    // Nobody writes it for somebody else, an owner included.
    if (isPersonalOnlySettingKey(key) && body.userId && body.userId !== actorContext.actor.actorId) {
      sendApiError(reply, 400, 'SETTING_PERSONAL_ONLY', 'Only the person themselves can change this.')
      return reply
    }

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const organization = await authorizeSettings(reply, actorContext, [key], body.scope, body.teamId)
    if (!organization) return reply
    if (key === DOCUMENT_PUBLIC_LINKS_SETTING_KEY && body.value != null
      && !DocumentPublicLinksSettingSchema.safeParse(body.value).success) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Set document links to allowed or off.')
    }
    if (key === AGENT_PAIRING_SETTING_KEY && body.value != null
      && !AgentPairingSettingSchema.safeParse(body.value).success) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Set agent pairing to allowed or off.')
    }
    if (key === LOCAL_INFERENCE_ENABLED_SETTING_KEY) {
      if (!isLocalInferenceEnabledValue(body.value)) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'Local Ollama enablement must be a boolean.')
        return reply
      }
      if (body.scope === 'user') {
        if (!body.userId) {
          sendApiError(reply, 400, 'VALIDATION_ERROR', 'Choose the person this administrative setting applies to.')
          return reply
        }
        const target = await isActiveScopedSettingMember(
          prisma, actorContext, organization, body.userId, deps.uoaIdentityDirectory,
        )
        if (target === 'unavailable') {
          sendApiError(reply, 503, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
            'UnlikeOtherAI could not confirm organisation membership. Try again shortly.')
          return reply
        }
        if (target === 'missing') {
          sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
          return reply
        }
      }
    }

    // A personal write sits under the caller's own team as well as the
    // organisation, and `writeScopedSetting` cannot know which team that is —
    // a person may be in several. Check it here, where the team is verified.
    if (body.scope === 'user') {
      const targetUserId = isAdminAuthoredScopedSettingKey(key) ? body.userId ?? userId : userId
      const requestedTeamId = body.teamId ?? actorContext.tenant.teamId ?? undefined
      const teamId = isAdminAuthoredScopedSettingKey(key)
        ? body.teamId ?? actorContext.tenant.teamId ?? null
        : isGuestActor(actorContext) ? actorContext.tenant.teamId ?? null
          : await resolveMemberScopedTeamId(prisma, actorContext, organization, userId, requestedTeamId)
      const current = await resolveScopedSetting(prisma, { organizationId, teamId, userId: targetUserId }, key)
      if (isLockedAbove(current, 'user')) {
        sendApiError(reply, 409, SCOPED_SETTING_ERROR_CODES.LOCKED_ABOVE, lockExplanation(
          current.lockedAtScope as 'organization' | 'team',
        ))
        return reply
      }
    }

    const result = await writeScopedSettingView(prisma, actorContext, {
      key,
      locked: body.locked,
      organizationId,
      scope: body.scope,
      teamId: body.teamId ?? null,
      updatedByUserId: userId,
      userId: body.scope === 'user'
        ? (isAdminAuthoredScopedSettingKey(key) ? body.userId ?? null : userId)
        : null,
      value: (body.value ?? null) as never,
    })
    if ('code' in result) return sendApiError(reply, result.status, result.code, result.error)
    return createApiResponse(ResolvedSettingListSchema.parse(result))
  })
}

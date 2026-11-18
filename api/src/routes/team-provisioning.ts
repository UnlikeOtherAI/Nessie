import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  DEFAULT_TEAM_INTERFACE,
  isAdminActor,
  UiLanguageSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  checkUoaSlugAvailability,
  createUoaOrganisation,
  createUoaTeamTeam,
  provisionOnce,
  ProvisioningKeyReusedError,
  resolveUoaRosterTeam,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
} from '../services/uoa-org-roster.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import type { RouteDeps } from './types.js'
import { registerTenantHostRoutes } from './tenant-hosts.js'
import { ORGANIZATION_CREATED_ACTION, TEAM_CREATED_ACTION } from '../services/provisioned-team-interface.js'
import { generatedOrganisationAddress } from '../services/generated-organisation-address.js'


// Shared by both routes: an organisation's address and a team's address are
// different things, but the field they arrive in has the same shape and the
// same rules, and UOA validates each against the right scope.
const ProvisioningBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  // The address the person chose. Omitted lets UOA derive one from the name;
  // supplied, UOA validates it and refuses with a reason rather than storing
  // something else. Nessie never derives or stores a slug of its own — the
  // labels belong to UOA.
  slug: z.string().trim().min(2).max(63).optional(),
  // Distinguishes a retry of one intent from a second intent. See the ledger
  // note below: without it, a retry after an ambiguous network failure mints a
  // second organisation nobody asked for.
  idempotencyKey: z.string().trim().min(8).max(200),
})

// A new organisation and its one team. The team's interface is the app the
// creating session belongs to, never anything the request says: the family
// app makes families and the work app makes work organisations
// (docs/standards/team-hosts.md, "Two apps, one sign-in"). A family's address
// is generated here, never chosen, never shown and never a tenant host
// (docs/standards/team-hosts.md, "A family has no address of its own").
// An `interface` an older admin still sends is dropped by the schema, unread.
const CreateOrganizationBodySchema = ProvisioningBodySchema.extend({
  // The creator's language, which the names of the team's starting set are
  // written in (`team-starting-set.ts` in @nessie/team-admin). Absent is English.
  language: UiLanguageSchema.optional(),
})

// A further team inside the organisation. `organizationWide` makes it the
// organisation's own team — everyone in the organisation is in it
// (docs/standards/team-model.md); only an owner or admin reaches this route.
const CreateTeamBodySchema = ProvisioningBodySchema.extend({
  organizationWide: z.boolean().optional(),
})

const SlugAvailableQuerySchema = z.object({
  slug: z.string().trim().min(1).max(63),
  scope: z.enum(['organisation', 'team']),
  // Required for a team address: availability is per organisation, never global.
  orgId: z.string().trim().min(1).optional(),
})

const ORG_CREATED_ACTION = ORGANIZATION_CREATED_ACTION

export const LEGACY_TEAM_CREATED_ACTIONS = [
  'workspace.external_created',
  TEAM_CREATED_ACTION,
] as const

const NEEDS_UOA_SESSION =
  'Sign in with UnlikeOtherAI to create an organisation.'

const auditRequestFields = (request: FastifyRequest) => ({
  requestId: request.id,
  ipAddress: request.ip ?? null,
  userAgent: typeof request.headers['user-agent'] === 'string'
    ? request.headers['user-agent']
    : null,
})

const sendProvisioningError = (
  request: FastifyRequest,
  reply: FastifyReply,
  error: unknown,
): boolean => {
  if (error instanceof ProvisioningKeyReusedError) {
    sendApiError(reply, 409, 'IDEMPOTENCY_KEY_REUSED',
      'This request was already used to create something else. Try again.')
    return true
  }
  if (error instanceof UoaRosterRejectedError) {
    // UOA never suffixes an organisation's address: a taken one is refused so
    // the person picks another name instead of landing on `acme-k4f2`.
    if (error.upstreamCode === 'ORG_SLUG_TAKEN') {
      sendApiError(
        reply,
        409,
        'ORG_SLUG_TAKEN',
        'An organisation with this address already exists. Pick another name or address.',
      )
      return true
    }
    // 400 with no owner is the one refusal a person can act on: it means UOA
    // has no record of them on this domain, which signing in again repairs.
    const missingOwner = error.upstreamCode === 'OWNER_REQUIRED'
      || error.upstreamCode === 'OWNER_NOT_ALLOWED'
    sendApiError(
      reply,
      error.statusCode === 429 ? 429 : missingOwner ? 409 : 400,
      error.statusCode === 429 ? 'UOA_RATE_LIMITED' : 'UOA_PROVISIONING_REJECTED',
      error.statusCode === 429
        ? 'UnlikeOtherAI is rate-limiting new organisations for this deployment. Try again shortly.'
        : missingOwner
          ? 'UnlikeOtherAI could not confirm your account on this deployment. Sign out and in again, then retry.'
          : 'UnlikeOtherAI refused the request.',
    )
    return true
  }
  if (error instanceof UoaRosterIdentityError) {
    sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', NEEDS_UOA_SESSION)
    return true
  }
  if (error instanceof UoaRosterUnavailableError) {
    request.log.warn({ err: error }, 'uoa provisioning failed')
    sendApiError(
      reply,
      502,
      'UOA_DIRECTORY_UNAVAILABLE',
      'UnlikeOtherAI is temporarily unavailable. Nothing was changed; try again.',
    )
    return true
  }
  return false
}

const requireUoaSubject = (
  actorContext: AuthorizedActionContext,
  reply: FastifyReply,
): string | null => {
  const subject = actorContext.actionContext.uoaIdentity?.subject
  if (!subject) {
    sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', NEEDS_UOA_SESSION)
    return null
  }
  return subject
}

export const registerTeamProvisioningRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  rosterDeps: UoaRosterDeps = {},
    directoryDeps: UoaDirectoryRefreshDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  directoryDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...directoryDeps }
  registerTenantHostRoutes(app, deps, rosterDeps, directoryDeps)
  const {
    prisma,
    requireActorContext,
    requireUserActor,
  } = deps

    app.post('/api/teams/organizations', { config: { sessionAuthority: 'organization', withoutAppTeam: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(CreateOrganizationBodySchema, request.body, reply)
    if (!body) return reply
    const teamInterface = request.sessionApp ?? DEFAULT_TEAM_INTERFACE
    if (teamInterface !== DEFAULT_TEAM_INTERFACE && body.slug !== undefined) {
      return sendApiError(reply, 400, 'ADDRESS_NOT_CHOSEN',
        'A family has no address to choose.')
    }
    const ownerUoaSub = requireUoaSubject(actorContext, reply)
    if (!ownerUoaSub) return reply
    // UOA refuses a taken address rather than suffixing it, so two families
    // with the same name would collide on a derived one. A family's address is
    // random instead: it is never shown and never served (see the schema above).
    const slug = teamInterface === DEFAULT_TEAM_INTERFACE ? body.slug : generatedOrganisationAddress()

    try {
      const team = await provisionOnce(
        prisma,
        auditRequestFields(request),
        {
          action: ORG_CREATED_ACTION,
          organizationId: actorContext.tenant.organizationId,
          userId: actorContext.actor.actorId,
          idempotencyKey: body.idempotencyKey,
          name: body.name,
          slug,
          resourceType: 'organization',
          teamInterface,
          ...(body.language ? { language: body.language } : {}),
        },
        () => createUoaOrganisation({ name: body.name, slug, ownerUoaSub }, rosterDeps),
      )
      return createApiResponse({ ...team, interface: teamInterface })
    } catch (error) {
      if (sendProvisioningError(request, reply, error)) return reply
      throw error
    }
  })

            app.get('/api/teams/slug-available', { config: { sessionAuthority: 'organization' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const query = parseInput(SlugAvailableQuerySchema, request.query, reply)
    if (!query) return reply

    try {
      const result = await checkUoaSlugAvailability(
        {
          slug: query.slug,
          scope: query.scope,
          ...(query.orgId ? { orgId: query.orgId } : {}),
        },
        rosterDeps,
      )
      return createApiResponse(result)
    } catch (error) {
      if (
        error instanceof UoaRosterUnavailableError ||
        error instanceof UoaRosterRejectedError
      ) {
        return createApiResponse({ available: null })
      }
      throw error
    }
  })

  app.post('/api/teams/teams', { config: { sessionAuthority: 'organization' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    if (!isAdminActor(actorContext)) {
      sendApiError(
        reply,
        403,
        'FORBIDDEN',
        'Only organisation owners and admins can create a team',
      )
      return reply
    }
    const body = parseInput(CreateTeamBodySchema, request.body, reply)
    if (!body) return reply
    if (body.organizationWide) return sendApiError(reply, 409, 'UOA_TEAM_POLICY_REQUIRED',
      'Team membership is managed by UnlikeOtherAI.')

    const sourceIdentity = actorContext.actionContext.uoaIdentity
    const team = sourceIdentity ? {
      externalOrgId: sourceIdentity.organizationId, externalTeamId: sourceIdentity.teamId,
    } : await resolveUoaRosterTeam(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? actorContext.actionContext.teamId,
    })
    if (!team) {
      sendApiError(
        reply,
        404,
        'TEAM_NOT_LINKED',
        'This team is not linked to an UnlikeOtherAI team',
      )
      return reply
    }

    try {
      const created = await provisionOnce(
        prisma,
        auditRequestFields(request),
        {
          action: TEAM_CREATED_ACTION,
          organizationId: actorContext.tenant.organizationId,
          userId: actorContext.actor.actorId,
          idempotencyKey: body.idempotencyKey,
          name: body.name,
          slug: body.slug,
          resourceType: 'team',
          // A team made in an organisation belongs to the app that made it too.
          teamInterface: request.sessionApp ?? DEFAULT_TEAM_INTERFACE,
        },
        async () => createUoaTeamTeam(
          team,
          { name: body.name, slug: body.slug },
          await withUoaRosterSubjectAssertion(
            team,
            actorContext.actionContext.uoaIdentity,
            rosterDeps,
          ),
        ),
      )
      return createApiResponse({ ...created, organizationWide: false })
    } catch (error) {
      if (sendProvisioningError(request, reply, error)) return reply
      throw error
    }
  })
}

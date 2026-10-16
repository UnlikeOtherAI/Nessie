import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolvePageLimit } from '@nessie/schemas'
import {
  CallLinkProviderSchema,
  createTeamForUser,
  isCallLinkProviderConfigured,
  ledgerAgentModelCatalogRequestHeaders,
  LedgerAgentModelCatalogError,
  listTeamsForOrganization,
  ProjectValidationError,
  UoaBoundOrganizationError,
  type CallLinkProvider,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { AddMemberBodySchema, CreateTeamBodySchema, ListTeamsQuerySchema } from '../contracts/team.js'
import {
  DeploymentModelCatalogQuerySchema,
  DeploymentModelRecordSchema,
  SetDeploymentModelEnabledBodySchema,
  SetDeploymentModelsEnabledBodySchema,
  SetDeploymentModelsEnabledResultSchema,
} from '../contracts/inference-model-catalog.js'
import { emitAuditEvent } from '../services/audit.js'
import { renameCachedUoaTeam } from '../services/uoa-directory-cache.js'
import { loadUoaTeamDirectory } from '../services/auth.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import {
  updateUoaTeamIdentity,
  resolveUoaRosterTeam,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
} from '../services/uoa-org-roster.js'
import {
  TeamModelCatalogError,
  listTeamModelCatalog,
  setTeamModelEnabled,
  setTeamModelsEnabled,
} from '../services/team-inference-model-catalog.js'
import type { PrismaClient as WidenedPrismaClient } from '../services/inference-control-plane-core.js'
import { requireUnboundMembershipManagement } from './membership-mode-gate.js'
import { mapCreatedTeamApiRecord, mapTeamDirectoryApiRecords } from './team-record-mapper.js'
import type { RouteDeps } from './types.js'

/**
 * Renaming a bound team relays the mutation to UOA and returns its accepted
 * label; Nessie does not persist that UOA-owned name.
 *
 * A UOA team maps 1:1 onto a Team and UOA is the authority for its name;
 * the local Team and anchor Project names stay null and are hydrated from the
 * live provider directory.
 * A local-only write would be the second copy of the org structure the SSO
 * invariant forbids, and the next roster read would revert it — which is why
 * this route used to answer `409 TEAM_NAME_OWNED_BY_IDP` and send people to
 * UOA's own admin to rename their team. It now relays instead: UOA stays
 * the authority, and the echoed name is returned to the caller and the bounded
 * in-memory directory cache only. A refusal or outage changes nothing locally.
 * A local install with no IdP (`externalTeamId` null)
 * owns its own names and still writes directly.
 */
const RenameTeamBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  // The team's address label, the left-most part of
  // `<teamSlug>.<orgSlug>.<base>`. Bounds only: the shape, the reserved words
  // and whether it is free inside the organisation are UOA's to judge, and it
  // refuses with a reason rather than coercing. Guessing those rules here
  // would mean two answers to the same question.
  slug: z.string().trim().min(2).max(63).optional(),
}).strict()

const UpdateTeamSettingsBodySchema = z.object({
  callProvider: CallLinkProviderSchema,
}).strict()

/** Prisma's unique-constraint refusal (P2002), read without importing the client at runtime. */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'

const configuredCallProviders = (): Record<CallLinkProvider, boolean> => ({
  google_meet: isCallLinkProviderConfigured('google_meet'),
  jitsi: isCallLinkProviderConfigured('jitsi'),
  microsoft_teams: isCallLinkProviderConfigured('microsoft_teams'),
})

const sendTeamModelCatalogError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof LedgerAgentModelCatalogError) {
    sendApiError(reply, 503, error.code, error.message)
    return true
  }
  if (error instanceof TeamModelCatalogError) {
    const status = error.code === 'TEAM_MODEL_CATALOG_TEAM_NOT_FOUND' ? 404 : 400
    sendApiError(reply, status, error.code, error.message)
    return true
  }
  return false
}

/**
 * `rosterDeps` is the injectable egress seam (pinned fetch + DNS) for the one
 * upstream call this file makes — renaming a UOA-bound team. Production
 * passes nothing; it mirrors `registerOrganizationRoutes`.
 */
export const registerTeamRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  rosterDeps: UoaRosterDeps = {},
  directoryDeps: UoaDirectoryRefreshDeps = {},
): void => {
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
    resolveMembershipRole,
    MEMBERSHIP_ROLES,
  } = deps

  const UOA_SESSION_MESSAGE =
    'This team is managed by UnlikeOtherAI. Sign in with UnlikeOtherAI and select this '
    + 'team to rename it.'

  /**
   * Relay a team rename to UnlikeOtherAI and answer with the name UOA
   * stored, or `null` once a refusal has been written to `reply`.
   *
   * The assertion UOA verifies names the caller's active org AND team, and UOA
   * additionally requires the asserted team to equal the one in the route,
   * so this can only ever rename the team the caller is standing in. That
   * is also the local entitlement rule: the owner/admin gate above was resolved
   * against the session's organisation.
   */
  const renameOnUnlikeOtherAI = async (
    request: FastifyRequest,
    reply: FastifyReply,
    input: {
      actorContext: AuthorizedActionContext
      name: string
      slug?: string | undefined
      teamId: string
    },
  ): Promise<{ name: string; slug: string | null } | null> => {
    const team = await resolveUoaRosterTeam(prisma, {
      organizationId: input.actorContext.tenant.organizationId,
      teamId: input.teamId,
    })
    if (!team) {
      sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', UOA_SESSION_MESSAGE)
      return null
    }

    try {
      const stored = await updateUoaTeamIdentity(
        team,
        { name: input.name, ...(input.slug === undefined ? {} : { slug: input.slug }) },
        withUoaRosterSubjectAssertion(
          team,
          input.actorContext.actionContext.uoaIdentity,
          rosterDeps,
        ),
      )
      return { name: stored.name ?? input.name, slug: stored.slug }
    } catch (error) {
      if (error instanceof UoaRosterIdentityError) {
        sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', UOA_SESSION_MESSAGE)
        return null
      }
      if (error instanceof UoaRosterRejectedError) {
        // UOA re-resolves the caller's live `teams.manage` capability and its
        // own name rules, so its refusal is the answer — never a reason to
        // write locally.
        sendApiError(
          reply,
          error.statusCode === 403 || error.statusCode === 404 ? error.statusCode : 400,
          'TEAM_RENAME_REJECTED',
          'UnlikeOtherAI refused the change. The address may already be taken or not '
            + 'allowed, or you may not have permission to change this team there.',
        )
        return null
      }
      if (error instanceof UoaRosterUnavailableError) {
        request.log.warn({ err: error }, 'uoa team rename relay failed')
        sendApiError(
          reply,
          502,
          'UOA_DIRECTORY_UNAVAILABLE',
          'The UnlikeOtherAI directory is temporarily unavailable',
        )
        return null
      }
      throw error
    }
  }

  app.get('/api/teams', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(ListTeamsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const directory = await loadUoaTeamDirectory(prisma, actorContext.actor.actorId, {
      identity: actorContext.actionContext.uoaIdentity,
      organizationId: actorContext.tenant.organizationId,
      providerType: actorContext.actionContext.uoaIdentity ? 'uoa' : 'local',
    }, directoryDeps)
    const externalTeamLabels = new Map((directory.uoaTeams ?? []).map((entry) => [entry.teamId, entry.label]))
    // The shared reader, so the `project_list` tool resolves a team name to the
    // same ids this page shows. Provider *availability* is a deployment fact the
    // API owns, so it is decorated here rather than baked into the record.
    const teams = await listTeamsForOrganization(prisma, {
      organizationId: actorContext.tenant.organizationId,
      externalTeamLabels,
      ...(actorContext.actionContext.uoaIdentity ? {
        currentUoaMembership: {
          externalTeamIds: new Set(request.uoaTeamIds ?? []),
          externalOrgId: request.uoaOrganizationId ?? '',
          userId: actorContext.actor.actorId,
        },
      } : {}),
      ...(query.projectId ? { projectIds: [query.projectId] } : {}),
      selectedTeamId: selectedTeamIdOf(actorContext.tenant),
      viewerUserId: actorContext.actor.actorId,
    })

    const callProviderAvailability = configuredCallProviders()

    return createApiResponse(mapTeamDirectoryApiRecords(teams, callProviderAvailability))
  })

  app.post('/api/teams', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(CreateTeamBodySchema, request.body, reply)
    if (!body) return reply
    // An organisation-wide team is built with its own project, so it names none.
    const organizationWide = body?.organizationWide === true

    // The same function the `team_create` tool calls, including the
    // project-belongs-to-this-organisation check behind the 404 and the
    // owner/admin check behind an organisation-wide team.
    let team
    try {
      team = await createTeamForUser(prisma, {
        name: body.name,
        organizationId: actorContext.tenant.organizationId,
        organizationWide,
        projectId: body.projectId,
        userId: actorContext.actor.actorId,
      })
    } catch (error) {
      if (error instanceof ProjectValidationError) {
        sendApiError(reply, 400, 'INVALID_INPUT', error.message)
        return reply
      }
      if (error instanceof UoaBoundOrganizationError) {
        // A team in a UOA-bound organisation is a UOA team; this door writes
        // only locally, so it points at the one that relays.
        sendApiError(reply, 403, 'TEAM_CREATION_OWNED_BY_IDP', error.message)
        return reply
      }
      throw error
    }
    if (!team) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'team.created',
      resourceType: 'team',
      resourceId: team.id,
      outcome: 'success',
      ...(organizationWide ? { metadata: { organizationWide: true } } : {}),
    })

    return reply.code(201).send(createApiResponse(
      mapCreatedTeamApiRecord(team, configuredCallProviders()),
    ))
  })

  app.post('/api/teams/:teamId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const { teamId } = request.params as { teamId: string }
    if (!await requireUnboundMembershipManagement(prisma, reply, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
    })) return reply

    const body = parseInput(AddMemberBodySchema, request.body, reply)
    if (!body) return reply

    const role = resolveMembershipRole(body.role)
    if (!role) {
      sendApiError(reply, 400, 'INVALID_ROLE', `role must be one of: ${MEMBERSHIP_ROLES.join(', ')}`)
      return reply
    }

    const team = await prisma.team.findUnique({
      where: { id: teamId },
      include: { project: true },
    })
    if (
      !team
      || team.systemManaged
      || team.project.channelRoot
      || team.project.organizationId !== actorContext.tenant.organizationId
    ) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return reply
    }

    // `userId` is raw request body. Confirm it belongs to this organisation so a
    // foreign-tenant id cannot be written into the membership table.
    const targetIsOrgMember = await prisma.organizationMember.count({
      where: {
        organizationId: actorContext.tenant.organizationId,
        userId: body.userId,
      },
    })
    if (targetIsOrgMember === 0) {
      sendApiError(reply, 404, 'USER_NOT_FOUND', 'User is not a member of this organization')
      return reply
    }

    try {
      await prisma.teamMember.create({
        data: {
          teamId,
          userId: body.userId,
          role,
        },
      })
    } catch (error) {
      // A person is in a team once (`@@unique([teamId, userId])`). Somebody
      // already there — added by someone else, or by a second click racing the
      // first — is a conflict the caller can act on, not an unexpected error.
      if (!isUniqueViolation(error)) throw error
      sendApiError(reply, 409, 'USER_ALREADY_IN_TEAM', 'This person is already in this team.')
      return reply
    }

    return reply.code(201).send(createApiResponse({ ok: true }))
  })

  app.patch('/api/teams/:teamId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(RenameTeamBodySchema, request.body, reply)
    if (!body) return reply

    const { teamId } = request.params as { teamId: string }
    const team = await prisma.team.findFirst({
      where: {
        id: teamId,
        project: { organizationId: actorContext.tenant.organizationId },
      },
      select: { externalTeamId: true, id: true },
    })
    if (!team) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return reply
    }

    // UOA first, then return its accepted name without persisting it locally.
    // See the note on RenameTeamBodySchema. A
    // local-mode team resolves to the requested name with no upstream call.
    const stored = team.externalTeamId
      ? await renameOnUnlikeOtherAI(request, reply, {
        actorContext,
        name: body.name,
        ...(body.slug === undefined ? {} : { slug: body.slug }),
        teamId: team.id,
      })
      // A local install owns its own names. It has no addresses at all, so a
      // slug sent to one is ignored rather than stored somewhere nothing reads.
      : { name: body.name, slug: null }
    if (stored === null) return reply

    if (team.externalTeamId) {
      // The switcher reads its labels from the bounded UOA directory cache, so a
      // rename that did not reach it would show the old name until the next
      // rotation — the team a person renamed while looking at it.
      renameCachedUoaTeam(
        actorContext.actor.actorId,
        team.externalTeamId,
        stored.name,
      )
      // `slug` only when UOA actually echoed one. Every existing caller of this
      // route asked to rename a team and nothing else; returning a field that
      // is null for all of them would change the answer's shape for everybody
      // to describe something none of them did.
      return createApiResponse({
        id: team.id,
        name: stored.name,
        ...(stored.slug === null ? {} : { slug: stored.slug }),
      })
    }

    const updated = await prisma.team.update({
      data: { name: stored.name },
      where: { id: team.id },
      select: { id: true, name: true },
    })
    return createApiResponse(updated)
  })

  /**
   * Team availability is a product setting layered under the organisation's
   * deployment policy. `listTeamModelCatalog` verifies both the team's tenant
   * and the live Ledger pair set before any local decision is read or written.
   */
  const teamModelCatalogueInput = async (
    actorContext: AuthorizedActionContext,
    teamId: string,
  ) => ({
    config: deps.config.model,
    ...(process.env.LEDGER_PUBLIC_URL
      ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
      : {}),
    organizationId: actorContext.tenant.organizationId,
    requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
      actorContext,
      ledgerIdentity: deps.ledgerIdentity,
    }),
    teamId,
  })
  const widenedPrisma = prisma as WidenedPrismaClient

  app.get('/api/teams/:teamId/inference/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const query = parseInput(DeploymentModelCatalogQuerySchema, request.query, reply)
    if (!query) return reply
    const { teamId } = request.params as { teamId: string }

    try {
      const page = await listTeamModelCatalog(widenedPrisma, {
        ...(await teamModelCatalogueInput(actorContext, teamId)),
        ...(query.cursor ? { cursor: query.cursor } : {}),
        ...(query.direction ? { direction: query.direction } : {}),
        limit: resolvePageLimit(query.limit),
        ...(query.model ? { model: query.model } : {}),
        ...(query.provider ? { provider: query.provider } : {}),
      })
      return createApiResponse(
        parseApiResponse(DeploymentModelRecordSchema.array(), page.data),
        page.meta,
      )
    } catch (error) {
      if (sendTeamModelCatalogError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/teams/:teamId/inference/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetDeploymentModelEnabledBodySchema, request.body, reply)
    if (!body) return reply
    const { teamId } = request.params as { teamId: string }

    try {
      const record = await setTeamModelEnabled(widenedPrisma, actorContext, {
        ...(await teamModelCatalogueInput(actorContext, teamId)),
        enabled: body.enabled,
        model: body.model,
        provider: body.provider,
      })
      return createApiResponse(parseApiResponse(DeploymentModelRecordSchema, record))
    } catch (error) {
      if (sendTeamModelCatalogError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/teams/:teamId/inference/model-catalog/bulk', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetDeploymentModelsEnabledBodySchema, request.body, reply)
    if (!body) return reply
    const { teamId } = request.params as { teamId: string }

    try {
      const result = await setTeamModelsEnabled(widenedPrisma, actorContext, {
        ...(await teamModelCatalogueInput(actorContext, teamId)),
        enabled: body.enabled,
        limit: 1,
        ...(body.model ? { model: body.model } : {}),
        ...(body.provider ? { provider: body.provider } : {}),
      })
      return createApiResponse(parseApiResponse(SetDeploymentModelsEnabledResultSchema, result))
    } catch (error) {
      if (sendTeamModelCatalogError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/teams/:teamId/settings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(UpdateTeamSettingsBodySchema, request.body, reply)
    if (!body) return reply
    if (!isCallLinkProviderConfigured(body.callProvider)) {
      sendApiError(
        reply,
        409,
        'PROVIDER_NOT_CONFIGURED',
        `The ${body.callProvider} call provider is not configured`,
      )
      return reply
    }

    const { teamId } = request.params as { teamId: string }
    const team = await prisma.team.findFirst({
      where: {
        id: teamId,
        project: { organizationId: actorContext.tenant.organizationId },
      },
      select: { id: true },
    })
    if (!team) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return reply
    }

    const updated = await prisma.team.update({
      where: { id: team.id },
      data: { callProvider: body.callProvider },
      select: { id: true, callProvider: true },
    })
    return createApiResponse(updated)
  })
}

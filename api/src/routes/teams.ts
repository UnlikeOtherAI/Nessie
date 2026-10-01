import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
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
  type CallLinkProvider,
} from '@nessie/team-admin'
import { freshTeamAuthority } from '@nessie/runtime'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  DeploymentModelCatalogQuerySchema,
  DeploymentModelRecordSchema,
  SetDeploymentModelEnabledBodySchema,
  SetDeploymentModelsEnabledBodySchema,
  SetDeploymentModelsEnabledResultSchema,
} from '../contracts/inference-model-catalog.js'
import { emitAuditEvent } from '../services/audit.js'
import { renameCachedUoaTeam } from '../services/uoa-directory-cache.js'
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
import type { RouteDeps } from './types.js'

/** UOA alone stores its Team label and address; this route returns its live echo. */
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
): void => {
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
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
    const original = await freshTeamAuthority()
    if (original.scope.organizationId !== input.actorContext.tenant.organizationId
      || original.scope.teamId !== input.teamId || original.scope.principalId !== input.actorContext.actor.actorId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return null
    }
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
          (await freshTeamAuthority()).uoaIdentity ?? undefined,
          rosterDeps,
        ),
      )
      await freshTeamAuthority()
      if (!stored.name) throw new UoaRosterUnavailableError('The directory omitted the stored Team name.')
      return { name: stored.name, slug: stored.slug }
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

    const query = request.query as { projectId?: string }
    // The shared reader, so the `project_list` tool resolves a team name to the
    // same ids this page shows. Provider *availability* is a deployment fact the
    // API owns, so it is decorated here rather than baked into the record.
    const teams = await listTeamsForOrganization(prisma, {
      organizationId: actorContext.tenant.organizationId,
      ...(query.projectId ? { projectIds: [query.projectId] } : {}),
      viewerUserId: actorContext.actor.actorId,
    })

    const callProviderAvailability = configuredCallProviders()

    return createApiResponse(teams.map((team) => ({
      ...team,
      callProviderAvailability,
    })))
  })

  app.post('/api/teams', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(RenameTeamBodySchema, request.body, reply)
    if (!body) return reply

    // The same fixed original-authority creator used by the team_create tool.
    let team
    try {
      team = await createTeamForUser(prisma, {
        name: body.name,
        organizationId: actorContext.tenant.organizationId,
        ...(body.slug === undefined ? {} : { slug: body.slug }),
        userId: actorContext.actor.actorId,
      })
    } catch (error) {
      if (error instanceof ProjectValidationError) {
        sendApiError(reply, 400, 'INVALID_INPUT', error.message)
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
    })

    return reply.code(201).send(createApiResponse({
      ...team,
      callProviderAvailability: configuredCallProviders(),
    }))
  })

  app.post('/api/teams/:teamId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const { teamId } = request.params as { teamId: string }
    await requireUnboundMembershipManagement(prisma, reply, {
      organizationId: actorContext.tenant.organizationId, teamId,
    })
    return reply
  })

  app.patch('/api/teams/:teamId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(RenameTeamBodySchema, request.body, reply)
    if (!body) return reply

    const { teamId } = request.params as { teamId: string }
    const original = await freshTeamAuthority()
    if (original.scope.teamId !== teamId || original.scope.organizationId !== actorContext.tenant.organizationId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return reply
    }
    if (!original.uoaIdentity) {
      sendApiError(reply, 409, 'NOT_READY', 'Local Team settings management is unavailable.')
      return reply
    }
    const stored = await renameOnUnlikeOtherAI(request, reply, { actorContext, name: body.name,
      ...(body.slug === undefined ? {} : { slug: body.slug }), teamId })
    if (!stored) return reply
    await freshTeamAuthority()
    renameCachedUoaTeam(actorContext.actor.actorId, original.uoaIdentity.teamId, stored.name)
    return createApiResponse({ id: teamId, name: stored.name,
      ...(stored.slug === null ? {} : { slug: stored.slug }) })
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
        DeploymentModelRecordSchema.array().parse(page.data),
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
      return createApiResponse(DeploymentModelRecordSchema.parse(record))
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
      return createApiResponse(SetDeploymentModelsEnabledResultSchema.parse(result))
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
    const original = await freshTeamAuthority()
    if (original.scope.teamId !== teamId || original.scope.organizationId !== actorContext.tenant.organizationId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return reply
    }
    sendApiError(reply, 409, 'NOT_READY', 'Team settings management is unavailable.')
    return reply
  })
}

import { registerTeamDirectoryRoutes } from './team-directory.js'
import { registerTeamArchiveRoutes } from './team-archive.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolvePageLimit } from '@nessie/schemas'
import {
  CallLinkProviderSchema,
  isCallLinkProviderConfigured,
  ledgerAgentModelCatalogRequestHeaders,
  LedgerAgentModelCatalogError,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  DeploymentModelCatalogQuerySchema,
  DeploymentModelRecordSchema,
  SetDeploymentModelEnabledBodySchema,
  SetDeploymentModelsEnabledBodySchema,
  SetDeploymentModelsEnabledResultSchema,
} from '../contracts/inference-model-catalog.js'
import type { UoaRosterDeps } from '../services/uoa-org-roster.js'
import { createTeamIdentityRelay } from './team-identity-relay.js'
import {
  TeamModelCatalogError,
  listTeamModelCatalog,
  setTeamModelEnabled,
  setTeamModelsEnabled,
} from '../services/team-inference-model-catalog.js'
import type { PrismaClient as WidenedPrismaClient } from '../services/inference-control-plane-core.js'
import { requireUnboundMembershipManagement } from './membership-mode-gate.js'
import type { RouteDeps } from './types.js'

/** UOA owns bound team identity; local installs own their names. */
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
) => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
    resolveMembershipRole,
    MEMBERSHIP_ROLES,
  } = deps

  const renameOnUnlikeOtherAI = createTeamIdentityRelay(prisma, rosterDeps)

  registerTeamDirectoryRoutes(app, deps)
  const shellReads = registerTeamArchiveRoutes(app, deps, rosterDeps)

  app.post('/api/teams/:teamId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const { teamId } = request.params as { teamId: string }
    if (!await requireUnboundMembershipManagement(prisma, reply, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
    })) return reply

    const body = request.body as { userId?: string; role?: string } | undefined
    if (!body?.userId) {
      sendApiError(reply, 400, 'USER_ID_REQUIRED', 'userId is required')
      return reply
    }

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

    // Bound names are written only to UOA. Local-mode teams write here.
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
  return shellReads
}

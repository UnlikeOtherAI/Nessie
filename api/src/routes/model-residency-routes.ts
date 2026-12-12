import type { FastifyInstance, FastifyReply } from 'fastify'
import { isAdminActor, type AuthorizedActionContext, type ModelResidencyScope } from '@nessie/schemas'
import { ScopedSettingError } from '@nessie/runtime'
import {
  isModelLevelAdmin,
  LedgerAgentModelCatalogError,
  ModelResidencyError,
  readModelResidencySettings,
  writeModelLevelAccess,
  writeModelResidency,
  writeModelResidencyRequired,
  type ModelResidencyViewer,
} from '@nessie/team-admin'

import {
  ModelResidencyQuerySchema,
  ModelResidencySettingsSchema,
  WriteModelLevelAccessBodySchema,
  WriteModelResidencyBodySchema,
  WriteModelResidencyRequiredBodySchema,
} from '../contracts/model-tier-plan.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { createModelTierSources } from '../services/model-tier-sources.js'
import { requireOrganizationTeam } from './team-target-query.js'
import type { RouteDeps } from './types.js'

/**
 * Admin › AI models: where models run and who may choose each level.
 *
 * - `GET /api/v1/inference/residency?scope=&teamId=` — the page's settings.
 * - `PUT /api/v1/inference/residency` — the organisation's place, or a team's own.
 * - `PUT /api/v1/inference/residency/required` — the organisation's "Require
 *   these settings for every team" switch.
 * - `PUT /api/v1/inference/level-access` — one level's access, at the
 *   organisation or a team.
 *
 * Who may: the organisation's owners and admins everything, for any team of
 * the organisation; the owners and admins of the working team (the session's
 * team) that team's place and stricter levels, while the switch is off. The
 * generic `PUT /api/v1/workflows/settings/scoped/:key` refuses both keys.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export const registerModelResidencyRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const { planSourcesFor } = createModelTierSources(deps)

  const sendRefusal = (reply: FastifyReply, error: unknown): boolean => {
    if (error instanceof ModelResidencyError || error instanceof ScopedSettingError) {
      sendApiError(reply, 409, error.code, error.message)
      return true
    }
    // Nothing is written against a catalogue that cannot be read.
    if (error instanceof LedgerAgentModelCatalogError) {
      sendApiError(reply, 503, error.code, error.message)
      return true
    }
    return false
  }

  const forbidden = (reply: FastifyReply): null => {
    sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
    return null
  }

  /**
   * The team a request is about and the caller's standing, once its gate has
   * passed; null when refused. At organisation scope the team is optional (the
   * page's working team); at team scope it is required.
   */
  const authorize = async (
    actorContext: AuthorizedActionContext,
    reply: FastifyReply,
    input: { scope: ModelResidencyScope; teamId?: string | undefined },
  ): Promise<{ teamId: string | null; viewer: ModelResidencyViewer } | null> => {
    const organisationAdmin = isAdminActor(actorContext)
    if (input.scope === 'organization' && !organisationAdmin) return forbidden(reply)
    if (input.scope === 'team' && !input.teamId) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'A team setting needs a team.')
      return null
    }
    const teamId = input.teamId ?? null
    if (teamId && !(await requireOrganizationTeam(prisma, reply, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
    }))) return null
    // A team's own owners and admins reach only the team they are working in.
    const teamAdmin = teamId !== null && teamId === actorContext.tenant.teamId && await isModelLevelAdmin(prisma, {
      sourceActor: actorContext,
      isOrganizationAdmin: false,
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    })
    if (input.scope === 'team' && !organisationAdmin && !teamAdmin) return forbidden(reply)
    return { teamId, viewer: { organisationAdmin, teamAdmin } }
  }

  const settingsFor = (
    actorContext: AuthorizedActionContext,
    scope: ModelResidencyScope,
    level: { teamId: string | null; viewer: ModelResidencyViewer },
  ) => readModelResidencySettings(prisma, {
    ...planSourcesFor(actorContext),
    organizationId: actorContext.tenant.organizationId,
    scope,
    teamId: level.teamId,
    viewer: level.viewer,
  }).then((settings) => ModelResidencySettingsSchema.parse(settings))

  app.get('/api/v1/inference/residency', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(ModelResidencyQuerySchema, request.query, reply)
    if (!query) return reply
    const level = await authorize(actorContext, reply, query)
    if (!level) return reply
    return createApiResponse(await settingsFor(actorContext, query.scope, level))
  })

  app.put('/api/v1/inference/residency', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(WriteModelResidencyBodySchema, request.body, reply)
    if (!body) return reply
    const level = await authorize(actorContext, reply, body)
    if (!level) return reply
    const teamId = body.scope === 'team' ? level.teamId : null
    try {
      await writeModelResidency(prisma, {
        ...planSourcesFor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        scope: body.scope,
        teamId,
        updatedByUserId: actorContext.actor.actorId,
        value: body.value,
      })
    } catch (error) {
      if (sendRefusal(reply, error)) return reply
      throw error
    }
    await emitAuditEvent(prisma, {
      action: 'inference.model_residency.updated',
      actorContext,
      metadata: { scope: body.scope, teamId, value: body.value },
      outcome: 'success',
      resourceId: teamId ?? actorContext.tenant.organizationId,
      resourceType: 'model_residency',
    })
    return createApiResponse(await settingsFor(actorContext, body.scope, level))
  })

  app.put('/api/v1/inference/residency/required', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(WriteModelResidencyRequiredBodySchema, request.body, reply)
    if (!body) return reply
    const level = await authorize(actorContext, reply, {
      scope: 'organization',
      ...(actorContext.tenant.teamId ? { teamId: actorContext.tenant.teamId } : {}),
    })
    if (!level) return reply
    await writeModelResidencyRequired(prisma, {
      organizationId: actorContext.tenant.organizationId,
      required: body.required,
      updatedByUserId: actorContext.actor.actorId,
    })
    await emitAuditEvent(prisma, {
      action: 'inference.model_residency.required_updated',
      actorContext,
      metadata: { required: body.required },
      outcome: 'success',
      resourceId: actorContext.tenant.organizationId,
      resourceType: 'model_residency',
    })
    return createApiResponse(await settingsFor(actorContext, 'organization', level))
  })

  app.put('/api/v1/inference/level-access', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(WriteModelLevelAccessBodySchema, request.body, reply)
    if (!body) return reply
    const level = await authorize(actorContext, reply, body)
    if (!level) return reply
    const teamId = body.scope === 'team' ? level.teamId : null
    try {
      await writeModelLevelAccess(prisma, {
        access: body.access,
        organizationId: actorContext.tenant.organizationId,
        scope: body.scope,
        teamId,
        tier: body.tier,
        updatedByUserId: actorContext.actor.actorId,
      })
    } catch (error) {
      if (sendRefusal(reply, error)) return reply
      throw error
    }
    await emitAuditEvent(prisma, {
      action: 'inference.model_level_access.updated',
      actorContext,
      metadata: { access: body.access, scope: body.scope, teamId, tier: body.tier },
      outcome: 'success',
      resourceId: teamId ?? actorContext.tenant.organizationId,
      resourceType: 'model_level_access',
    })
    return createApiResponse(await settingsFor(actorContext, body.scope, level))
  })
}

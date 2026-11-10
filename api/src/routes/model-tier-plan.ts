import type { FastifyInstance, FastifyReply } from 'fastify'
import { MODEL_RESIDENCIES, type AuthorizedActionContext, type ModelResidencyScope } from '@nessie/schemas'
import { ScopedSettingError } from '@nessie/runtime'
import {
  LedgerAgentModelCatalogError,
  listModelTierOffers,
  ModelResidencyError,
  ModelTierPlanError,
  readModelResidencySettings,
  readModelTierPlanSettings,
  writeModelResidency,
  writeModelTierPlan,
} from '@nessie/team-admin'

import {
  ModelResidencyQuerySchema,
  ModelResidencySettingsSchema,
  ModelTierOffersSchema,
  ModelTierPlanSettingsSchema,
  WriteModelResidencyBodySchema,
  WriteModelTierPlanBodySchema,
} from '../contracts/model-tier-plan.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import { createModelTierSources } from './model-tier-sources.js'
import { requireOrganizationTeam } from './team-target-query.js'
import type { RouteDeps } from './types.js'

/**
 * Model tiers and residency.
 *
 * - `GET /api/inference/tiers` — the tiers a team's people may pick, under the
 *   team's residency. Any member; the team is the agent's own (`?agentId=`)
 *   or the session's, exactly as `GET /api/inference/model-tiers` resolves it.
 * - `GET` / `PUT /api/inference/tier-plan` — the installation's plan: instance
 *   administration, so `User.superAdmin` and never an organisation's owner.
 * - `GET` / `PUT /api/inference/residency` — an organisation's or a team's
 *   residency: an owner's or admin's, the team inside the acting organisation.
 *   The generic `PUT /api/settings/scoped/:key` refuses this key.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export const registerModelTierPlanRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin, requireSuperAdmin, requireUserActor } = deps
  const { planSourcesFor } = createModelTierSources(deps)

  /** The refusals a write can end in, each with its own status. */
  const sendWriteRefusal = (reply: FastifyReply, error: unknown): boolean => {
    if (error instanceof ModelTierPlanError) {
      // The residency and tier ride in `details`, so the page can mark the row.
      sendApiError(reply, 400, error.code, error.message, undefined, { residency: error.residency, tier: error.tier })
      return true
    }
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

  /** The level a residency read or write names, once its gate has passed; null when refused. */
  const authorizeLevel = async (
    actorContext: AuthorizedActionContext,
    reply: FastifyReply,
    input: { scope: ModelResidencyScope; teamId?: string | undefined },
  ): Promise<{ teamId: string | null } | null> => {
    if (!requireOrgAdmin(actorContext, reply)) return null
    if (input.scope === 'organization') return { teamId: null }
    if (!input.teamId) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'A team setting needs a team.')
      return null
    }
    const inOrganization = await requireOrganizationTeam(prisma, reply, {
      organizationId: actorContext.tenant.organizationId,
      teamId: input.teamId,
    })
    return inOrganization ? { teamId: input.teamId } : null
  }

  app.get('/api/inference/tiers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(AgentModelTeamQuerySchema, request.query, reply)
    if (!query) return reply
    const team = await resolveAgentModelTeam(deps, actorContext, reply, query.agentId)
    if (!team) return reply

    // Each estimate is two integers and the amount they are stated for; no
    // price, rate or token count is in this answer.
    const offers = await listModelTierOffers(prisma, {
      ...planSourcesFor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: team.teamId,
    })
    return createApiResponse(ModelTierOffersSchema.parse(offers))
  })

  app.get('/api/inference/tier-plan', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const settings = await readModelTierPlanSettings(prisma, planSourcesFor(actorContext))
    return createApiResponse(ModelTierPlanSettingsSchema.parse(settings))
  })

  app.put('/api/inference/tier-plan', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const body = parseInput(WriteModelTierPlanBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const settings = await writeModelTierPlan(prisma, {
        ...planSourcesFor(actorContext),
        updatedByUserId: actorContext.actor.actorId,
        value: body.value,
      })
      // Policy, not the value: how many tiers each residency has, whether a
      // credits-per-dollar conversion is set and whether a plan is saved. No
      // model names and no figures.
      await emitAuditEvent(prisma, {
        action: 'inference.model_tier_plan.updated',
        actorContext,
        metadata: {
          conversionSet: settings.value.creditsPerUsd !== null,
          saved: settings.saved,
          tierCounts: Object.fromEntries(MODEL_RESIDENCIES.map((residency) =>
            [residency, settings.value.ladders[residency].length])),
        },
        outcome: 'success',
        resourceId: 'installation',
        resourceType: 'model_tier_plan',
      })
      return createApiResponse(ModelTierPlanSettingsSchema.parse(settings))
    } catch (error) {
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/inference/residency', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(ModelResidencyQuerySchema, request.query, reply)
    if (!query) return reply
    const level = await authorizeLevel(actorContext, reply, query)
    if (!level) return reply

    const settings = await readModelResidencySettings(prisma, {
      ...planSourcesFor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      scope: query.scope,
      teamId: level.teamId,
    })
    return createApiResponse(ModelResidencySettingsSchema.parse(settings))
  })

  app.put('/api/inference/residency', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const body = parseInput(WriteModelResidencyBodySchema, request.body, reply)
    if (!body) return reply
    const level = await authorizeLevel(actorContext, reply, body)
    if (!level) return reply

    const locked = body.scope === 'organization' ? body.locked ?? false : false
    try {
      const settings = await writeModelResidency(prisma, {
        ...planSourcesFor(actorContext),
        locked,
        organizationId: actorContext.tenant.organizationId,
        scope: body.scope,
        teamId: level.teamId,
        updatedByUserId: actorContext.actor.actorId,
        value: body.value,
      })
      await emitAuditEvent(prisma, {
        action: 'inference.model_residency.updated',
        actorContext,
        metadata: { locked, scope: body.scope, teamId: level.teamId, value: body.value },
        outcome: 'success',
        resourceId: level.teamId ?? actorContext.tenant.organizationId,
        resourceType: 'model_residency',
      })
      return createApiResponse(ModelResidencySettingsSchema.parse(settings))
    } catch (error) {
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })
}

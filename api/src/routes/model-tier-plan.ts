import type { FastifyInstance, FastifyReply } from 'fastify'
import { isAdminActor, MODEL_RESIDENCIES } from '@nessie/schemas'
import {
  isModelLevelAdmin,
  LedgerAgentModelCatalogError,
  listCallerModelTierOffers,
  ModelTierPlanError,
  readModelTierPlanSettings,
  writeModelTierPlan,
} from '@nessie/team-admin'

import {
  ModelTierOffersSchema,
  ModelTierPlanSettingsSchema,
  WriteModelTierPlanBodySchema,
} from '../contracts/model-tier-plan.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import { createModelTierSources } from '../services/model-tier-sources.js'
import type { RouteDeps } from './types.js'

/**
 * Model tiers and the installation's plan.
 *
 * - `GET /api/v1/inference/tiers` — the tiers a team's people may pick, in the
 *   team's place, each with who may choose it and whether the caller may. Any
 *   member; the team is the agent's own (`?agentId=`) or the session's,
 *   exactly as `GET /api/v1/inference/model-tiers` resolves it.
 * - `GET` / `PUT /api/v1/inference/tier-plan` — the installation's plan: instance
 *   administration, so `User.superAdmin` and never an organisation's owner.
 *
 * Where models run and who may choose a level: `model-residency-routes.ts`.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export const registerModelTierPlanRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireSuperAdmin } = deps
  const { planSourcesFor } = createModelTierSources(deps)

  /** The refusals a plan write can end in, each with its own status. */
  const sendWriteRefusal = (reply: FastifyReply, error: unknown): boolean => {
    if (error instanceof ModelTierPlanError) {
      // The place and tier ride in `details`, so the page can mark the row.
      sendApiError(reply, 400, error.code, error.message, undefined, { residency: error.residency, tier: error.tier })
      return true
    }
    // Nothing is written against a catalogue that cannot be read.
    if (error instanceof LedgerAgentModelCatalogError) {
      sendApiError(reply, 503, error.code, error.message)
      return true
    }
    return false
  }

  app.get('/api/v1/inference/tiers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(AgentModelTeamQuerySchema, request.query, reply)
    if (!query) return reply
    const team = await resolveAgentModelTeam(deps, actorContext, reply, query.agentId)
    if (!team) return reply

    // Each estimate is two integers and the amount they are stated for; no
    // price, rate or token count is in this answer.
    const offers = await listCallerModelTierOffers(prisma, {
      ...planSourcesFor(actorContext),
      isAdmin: await isModelLevelAdmin(prisma, {
        sourceActor: actorContext,
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: team.teamId,
        userId: actorContext.actor.actorId,
      }),
      organizationId: actorContext.tenant.organizationId,
      teamId: team.teamId,
    })
    return createApiResponse(ModelTierOffersSchema.parse(offers))
  })

  app.get('/api/v1/inference/tier-plan', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const settings = await readModelTierPlanSettings(prisma, planSourcesFor(actorContext))
    return createApiResponse(ModelTierPlanSettingsSchema.parse(settings))
  })

  app.put('/api/v1/inference/tier-plan', async (request, reply) => {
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
      // Policy, not the value: how many tiers each place has, whether a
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
}

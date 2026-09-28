import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AuthorizedActionContext, ModelTierScope } from '@nessie/schemas'
import { ScopedSettingError } from '@nessie/runtime'
import {
  ledgerAgentModelCatalogRequestHeaders,
  LedgerAgentModelCatalogError,
  ModelTiersError,
  readModelTierSettings,
  resolveEffectiveModelTiers,
  writeModelTierSettings,
  type ModelTierCatalogueSource,
} from '@nessie/team-admin'

import {
  EffectiveModelTiersSchema,
  ModelTierSettingsQuerySchema,
  ModelTiersSettingsSchema,
  WriteModelTiersSettingsBodySchema,
} from '../contracts/model-tiers.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import { requireOrganizationTeam } from './team-target-query.js'
import type { RouteDeps } from './types.js'

/**
 * Simple model choices — `inference.modelTiers` through its own routes.
 *
 * The generic `PUT /api/settings/scoped/:key` refuses this key: a ladder is
 * validated against the live catalogue of the scope it is written at, and a
 * write that skipped that would let a level name a model the scope may not
 * use. The gates are the catalogue's: the organisation is its owner's (as
 * `GET /api/inference/model-catalog`), a team is any owner's or admin's for a
 * team of this organisation (as `/api/teams/:teamId/inference/model-catalog`).
 *
 * Rule: docs/standards/inference-model-availability.md → "Simple model choices".
 */
export const registerModelTierRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin, requireOwner, requireUserActor } = deps

  const catalogueFor = (actorContext: AuthorizedActionContext): ModelTierCatalogueSource => ({
    config: deps.config.model,
    ...(process.env.LEDGER_PUBLIC_URL
      ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
      : {}),
    requestHeaders: () => ledgerAgentModelCatalogRequestHeaders({
      actorContext,
      ledgerIdentity: deps.ledgerIdentity,
    }),
  })

  /** The level a settings read or write names, once its gate has passed; null when refused. */
  const authorizeLevel = async (
    actorContext: AuthorizedActionContext,
    reply: FastifyReply,
    input: { scope: ModelTierScope; teamId?: string | undefined },
  ): Promise<{ teamId: string | null } | null> => {
    if (input.scope === 'organization') {
      return requireOwner(actorContext, reply) ? { teamId: null } : null
    }
    if (!requireOrgAdmin(actorContext, reply)) return null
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

  app.get('/api/inference/model-tiers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(AgentModelTeamQuerySchema, request.query, reply)
    if (!query) return reply
    const team = await resolveAgentModelTeam(deps, actorContext, reply, query.agentId)
    if (!team) return reply

    const effective = await resolveEffectiveModelTiers(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: team.teamId,
    })
    return createApiResponse(EffectiveModelTiersSchema.parse(effective))
  })

  app.get('/api/inference/model-tiers/settings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(ModelTierSettingsQuerySchema, request.query, reply)
    if (!query) return reply
    const level = await authorizeLevel(actorContext, reply, query)
    if (!level) return reply

    // An unreadable catalogue is part of the answer (`choices: null` with its
    // reason), so the page can still show what is saved and in force.
    const settings = await readModelTierSettings(prisma, {
      catalogue: catalogueFor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      scope: query.scope,
      teamId: level.teamId,
    })
    return createApiResponse(ModelTiersSettingsSchema.parse(settings))
  })

  app.put('/api/inference/model-tiers/settings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const body = parseInput(WriteModelTiersSettingsBodySchema, request.body, reply)
    if (!body) return reply
    const level = await authorizeLevel(actorContext, reply, body)
    if (!level) return reply

    const locked = body.scope === 'organization' ? body.locked ?? false : false
    try {
      const settings = await writeModelTierSettings(prisma, {
        catalogue: catalogueFor(actorContext),
        locked,
        organizationId: actorContext.tenant.organizationId,
        scope: body.scope,
        teamId: level.teamId,
        updatedByUserId: actorContext.actor.actorId,
        value: body.value,
      })
      // Policy, not the value: which level, whether it is on, how many levels
      // and whether teams may set their own. Model names are not needed.
      await emitAuditEvent(prisma, {
        action: 'inference.model_tiers.updated',
        actorContext,
        metadata: {
          enabled: body.value?.enabled ?? false,
          locked,
          scope: body.scope,
          teamId: level.teamId,
          tierCount: body.value?.tiers.length ?? 0,
        },
        outcome: 'success',
        resourceId: level.teamId ?? actorContext.tenant.organizationId,
        resourceType: 'model_tiers',
      })
      return createApiResponse(ModelTiersSettingsSchema.parse(settings))
    } catch (error) {
      if (error instanceof ModelTiersError) {
        // The level rides in `details`, so the page can mark the row it names.
        sendApiError(
          reply, 400, error.code, error.message, undefined,
          error.level === undefined ? undefined : { level: error.level },
        )
        return reply
      }
      if (error instanceof ScopedSettingError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      // Nothing is written against a catalogue that cannot be read.
      if (error instanceof LedgerAgentModelCatalogError) {
        sendApiError(reply, 503, error.code, error.message)
        return reply
      }
      throw error
    }
  })
}

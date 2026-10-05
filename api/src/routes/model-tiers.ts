import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AuthorizedActionContext, ModelTierScope } from '@nessie/schemas'
import { ScopedSettingError } from '@nessie/runtime'
import {
  createModelTierPriceHold,
  ledgerAgentModelCatalogRequestHeaders,
  LedgerAgentModelCatalogError,
  listLedgerModelServicePrices,
  ModelTiersError,
  readInstallationModelTierSettings,
  readModelTierSettings,
  resolveEffectiveModelTiers,
  writeInstallationModelTierSettings,
  writeModelTierSettings,
  type ModelTierCatalogueSource,
  type ModelTierPriceSource,
} from '@nessie/team-admin'

import {
  EffectiveModelTiersSchema,
  InstallationModelTiersSettingsSchema,
  ModelTierSettingsQuerySchema,
  ModelTiersSettingsSchema,
  WriteInstallationModelTiersBodySchema,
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
 * use. The gates are the catalogue's: the organisation and every team of it
 * are an owner's or admin's (as `GET /api/inference/model-catalog` and
 * `/api/teams/:teamId/inference/model-catalog`). The installation's defaults
 * above them are the instance operator's (`User.superAdmin`).
 *
 * Rule: docs/standards/inference-model-availability.md → "Simple model choices".
 */
export const registerModelTierRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin, requireSuperAdmin, requireUserActor } = deps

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

  // The model service's published prices, held by this server for at most a
  // minute and never persisted: the source of every level's estimate.
  const holdPrices = createModelTierPriceHold()
  const pricesFor = (actorContext: AuthorizedActionContext): ModelTierPriceSource => {
    const catalogue = catalogueFor(actorContext)
    return () => holdPrices(async () => listLedgerModelServicePrices({
      config: catalogue.config,
      ...(catalogue.ledgerPublicUrl ? { ledgerPublicUrl: catalogue.ledgerPublicUrl } : {}),
      requestHeaders: await catalogue.requestHeaders(),
    }))
  }

  /** The refusals a ladder write can end in, each with its own status. */
  const sendWriteRefusal = (reply: FastifyReply, error: unknown): boolean => {
    if (error instanceof ModelTiersError) {
      // The level rides in `details`, so the page can mark the row it names.
      sendApiError(
        reply, 400, error.code, error.message, undefined,
        error.level === undefined ? undefined : { level: error.level },
      )
      return true
    }
    if (error instanceof ScopedSettingError) {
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

  /** The level a settings read or write names, once its gate has passed; null when refused. */
  const authorizeLevel = async (
    actorContext: AuthorizedActionContext,
    reply: FastifyReply,
    input: { scope: ModelTierScope; teamId?: string | undefined },
  ): Promise<{ teamId: string | null } | null> => {
    if (input.scope === 'organization') {
      return requireOrgAdmin(actorContext, reply) ? { teamId: null } : null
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

    // Each level's estimate is two integers and the amount they are stated
    // for; no price, rate or token count is in this answer.
    const effective = await resolveEffectiveModelTiers(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: team.teamId,
    }, pricesFor(actorContext))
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
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })

  // The installation's defaults: instance administration, not organisation
  // administration, so `User.superAdmin` — as `/api/ops/health` and the
  // platform announcements are — and never an organisation's owner role.
  app.get('/api/inference/model-tiers/installation', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const settings = await readInstallationModelTierSettings(prisma, {
      catalogue: catalogueFor(actorContext),
      prices: pricesFor(actorContext),
    })
    return createApiResponse(InstallationModelTiersSettingsSchema.parse(settings))
  })

  app.put('/api/inference/model-tiers/installation', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const body = parseInput(WriteInstallationModelTiersBodySchema, request.body, reply)
    if (!body) return reply

    try {
      // An omitted lock keeps the stored one; the write answers with what stands.
      const settings = await writeInstallationModelTierSettings(prisma, {
        catalogue: catalogueFor(actorContext),
        locked: body.locked,
        prices: pricesFor(actorContext),
        updatedByUserId: actorContext.actor.actorId,
        value: body.value,
      })
      // Policy, not the value: whether it is on, how many levels, whether a
      // credits-per-dollar conversion is set and whether organisations may set
      // their own. No model names and no figures.
      await emitAuditEvent(prisma, {
        action: 'inference.model_tiers.installation_updated',
        actorContext,
        metadata: {
          conversionSet: settings.value?.creditsPerUsd != null,
          enabled: settings.value?.enabled ?? false,
          locked: settings.locked,
          tierCount: settings.value?.tiers.length ?? 0,
        },
        outcome: 'success',
        resourceId: 'installation',
        resourceType: 'model_tiers',
      })
      return createApiResponse(InstallationModelTiersSettingsSchema.parse(settings))
    } catch (error) {
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })
}

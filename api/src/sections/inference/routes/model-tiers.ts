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

import { emitAuditEvent } from '../../../platform/audit.js'
import { createApiResponse, parseRequest, sendApiError } from '../../../platform/http.js'
import { requireOrganizationTeam } from '../../../platform/team-target.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from '../../../routes/agent-model-team.js'
import {
  EffectiveModelTiersSchema,
  ModelTierSettingsQuerySchema,
  ModelTiersSettingsSchema,
  WriteModelTiersSettingsBodySchema,
} from '../contracts/model-tiers.js'
import type { InferenceSectionDeps } from '../deps.js'

export type ModelTierRouteDeps = Pick<
  InferenceSectionDeps,
  | 'config'
  | 'isAgentAccessibleToActor'
  | 'ledgerIdentity'
  | 'prisma'
  | 'requireActorContext'
  | 'requireOrgAdmin'
  | 'requireOwner'
  | 'requireUserActor'
>

/**
 * Simple model choices — mounted under `/api/v1/inference/model-tiers`.
 */
export const registerModelTierRoutes = (
  app: FastifyInstance,
  deps: ModelTierRouteDeps,
): void => {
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

  app.get('/model-tiers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const parsed = parseRequest({ query: AgentModelTeamQuerySchema }, request, reply)
    if (!parsed) return reply
    const team = await resolveAgentModelTeam(deps, actorContext, reply, parsed.query.agentId)
    if (!team) return reply

    const effective = await resolveEffectiveModelTiers(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: team.teamId,
    })
    return createApiResponse(EffectiveModelTiersSchema.parse(effective))
  })

  app.get('/model-tiers/settings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const parsed = parseRequest({ query: ModelTierSettingsQuerySchema }, request, reply)
    if (!parsed) return reply
    const level = await authorizeLevel(actorContext, reply, parsed.query)
    if (!level) return reply

    const settings = await readModelTierSettings(prisma, {
      catalogue: catalogueFor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      scope: parsed.query.scope,
      teamId: level.teamId,
    })
    return createApiResponse(ModelTiersSettingsSchema.parse(settings))
  })

  app.put('/model-tiers/settings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const parsed = parseRequest({ body: WriteModelTiersSettingsBodySchema }, request, reply)
    if (!parsed) return reply
    const level = await authorizeLevel(actorContext, reply, parsed.body)
    if (!level) return reply

    const locked = parsed.body.scope === 'organization' ? parsed.body.locked ?? false : false
    try {
      const settings = await writeModelTierSettings(prisma, {
        catalogue: catalogueFor(actorContext),
        locked,
        organizationId: actorContext.tenant.organizationId,
        scope: parsed.body.scope,
        teamId: level.teamId,
        updatedByUserId: actorContext.actor.actorId,
        value: parsed.body.value,
      })
      await emitAuditEvent(prisma, {
        action: 'inference.model_tiers.updated',
        actorContext,
        metadata: {
          enabled: parsed.body.value?.enabled ?? false,
          locked,
          scope: parsed.body.scope,
          teamId: level.teamId,
          tierCount: parsed.body.value?.tiers.length ?? 0,
        },
        outcome: 'success',
        resourceId: level.teamId ?? actorContext.tenant.organizationId,
        resourceType: 'model_tiers',
      })
      return createApiResponse(ModelTiersSettingsSchema.parse(settings))
    } catch (error) {
      if (error instanceof ModelTiersError) {
        sendApiError(
          reply,
          400,
          error.code,
          error.message,
          undefined,
          error.level === undefined ? undefined : { level: error.level },
        )
        return reply
      }
      if (error instanceof ScopedSettingError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      if (error instanceof LedgerAgentModelCatalogError) {
        sendApiError(reply, 503, error.code, error.message)
        return reply
      }
      throw error
    }
  })
}

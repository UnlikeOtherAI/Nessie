import { isAdminActor } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepWaterAgentAccessResponseSchema,
  IntegratedProductResponseSchema,
  IntegrationPluginManifestSchema,
  ProductSurfaceDirectoryEntrySchema,
  SetDeepWaterAgentAccessRequestSchema,
  SetProductTeamEnablementRequestSchema,
  type AuthorizedActionContext,
  type DeepWaterResearchReadiness,
} from '@nessie/schemas'

import { createApiResponse, parseInput, parseOutput, sendApiError } from '../../lib/api.js'
import {
  DEEP_WATER_AGENT_ACCESS_ERROR_CODES,
  DeepWaterAgentAccessError,
  getDeepWaterAgentAccess,
  setDeepWaterAgentAccess,
} from '../../services/deepwater-agent-access.js'
import {
  DEEP_WATER_PRODUCT_SLUG,
  LedgerDeepWaterCatalogUnavailableError,
  LedgerDeepWaterActiveRunsError,
  LedgerDeepWaterEnablementPersistenceError,
  LedgerDeepWaterMcpUrlUnsetError,
  LedgerAppApiKeyUnsetError,
  LedgerIdentityConfigurationUnsetError,
  setDeepWaterTeamEnablement,
} from '../../services/deepwater-activation.js'
import { withDeepCrmReadiness } from '../../services/deepcrm-readiness.js'
import type { DeepCrmProbeFn } from '../../services/deepcrm-sync.js'
import { resolveDeepWaterResearchReadiness } from '../../services/deepwater-research-readiness.js'
import { listProductSurfaceDirectory } from '../../services/integration-product-surfaces.js'
import { getIntegrationPluginManifest } from '../../services/integration-plugin-manifests.js'
import { listIntegratedProducts, setProductTeamEnablement } from '../../services/integrations.js'
import { ensurePersonalAssistantBootstrap } from '../../services/personal-assistant.js'
import type { RouteDeps } from '../types.js'
import { registerDeepCrmRoutes } from './deep-crm.js'
import { ProductSlugParamsSchema } from './route-schemas.js'

export const registerIntegrationProductRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  // DeepCRM cannot be reached from a test; its sync's probe is the seam.
  deepCrmProbe?: DeepCrmProbeFn,
): void => {
  // DeepCRM's Refresh / Sync as me and the member-safe agent-tools read.
  registerDeepCrmRoutes(app, deps, deepCrmProbe)
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
    requireUserActor,
  } = deps

  /**
   * The `deep-water` entry carries whether this person can start research in
   * this team (Water plan nessie.md §7.1 "Readiness"); every other entry is
   * unchanged. No team context, no research readiness: research lives in a team.
   */
  const withResearchReadiness = async <T extends { slug: string }>(
    products: T[],
    actorContext: AuthorizedActionContext,
    teamId: string | null | undefined,
  ): Promise<Array<T & { research?: DeepWaterResearchReadiness }>> => {
    if (!teamId || !products.some((product) => product.slug === DEEP_WATER_PRODUCT_SLUG)) return products
    const research = await resolveDeepWaterResearchReadiness(prisma, actorContext, {
      teamId,
      ledgerIdentity: deps.ledgerIdentity,
    })
    return products.map((product) => product.slug === DEEP_WATER_PRODUCT_SLUG ? { ...product, research } : product)
  }

  /**
   * The readiness blocks of the managed products: `research` on `deep-water`,
   * `crm` on `deep-crm` — each only inside a team context.
   */
  const withTeamReadiness = async <T extends { slug: string }>(
    products: T[],
    actorContext: AuthorizedActionContext,
    teamId: string | null | undefined,
  ) => withDeepCrmReadiness(
    prisma,
    await withResearchReadiness(products, actorContext, teamId),
    actorContext,
    { teamId, available: Boolean(deps.deepCrmMcpIdentity) },
  )

  app.get('/api/integrations/products', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const products = await listIntegratedProducts(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId,
      userId: actorContext.actor.actorId,
    })

    return createApiResponse(IntegratedProductResponseSchema.array().parse(
      await withTeamReadiness(products, actorContext, actorContext.tenant.teamId),
    ))
  })

  app.get('/api/integrations/product-surfaces', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const directory = await listProductSurfaceDirectory(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(parseOutput(ProductSurfaceDirectoryEntrySchema.array(), directory))
  })

  app.get('/api/integrations/products/:productSlug/manifest', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply

    const manifest = getIntegrationPluginManifest(params.productSlug)
    if (!manifest) {
      sendApiError(reply, 404, 'INTEGRATION_MANIFEST_NOT_FOUND', 'Integration manifest not found')
      return reply
    }

    return createApiResponse(IntegrationPluginManifestSchema.parse(manifest))
  })

  app.get('/api/integrations/products/:productSlug/agent-access', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.productSlug !== DEEP_WATER_PRODUCT_SLUG) {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'TEAM_CONTEXT_REQUIRED', 'A team context is required')
      return reply
    }

    const access = await getDeepWaterAgentAccess(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    })
    const isOrganizationAdmin = isAdminActor(actorContext)
    return createApiResponse(DeepWaterAgentAccessResponseSchema.parse({
      ...access,
      // Ordinary members need the PA readiness gate for launch, but only an
      // owner gets the organization-wide shared-agent administration list.
      sharedAgents: isOrganizationAdmin ? access.sharedAgents : [],
    }))
  })

  app.patch('/api/integrations/products/:productSlug/agent-access', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.productSlug !== DEEP_WATER_PRODUCT_SLUG) {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }
    const body = parseInput(
      SetDeepWaterAgentAccessRequestSchema,
      request.body,
      reply,
    )
    if (!body) return reply
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'TEAM_CONTEXT_REQUIRED', 'A team context is required')
      return reply
    }

    let agentId = body.target === 'agent' ? body.agentId : null
    if (body.target === 'personal_assistant') {
      const current = await getDeepWaterAgentAccess(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId,
        userId: actorContext.actor.actorId,
      })
      agentId = current.personalAssistant?.agentId ?? null
      if (!agentId && body.enabled) {
        const bootstrap = await ensurePersonalAssistantBootstrap(prisma, {
          organizationId: actorContext.tenant.organizationId,
          teamId,
          userId: actorContext.actor.actorId,
        })
        agentId = bootstrap.agentId
      }
      if (!agentId) {
        return createApiResponse(DeepWaterAgentAccessResponseSchema.parse(current))
      }
    }
    if (!agentId) {
      sendApiError(reply, 404, 'DEEP_WATER_AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    try {
      await setDeepWaterAgentAccess(prisma, {
        agentId,
        enabled: body.enabled,
        organizationId: actorContext.tenant.organizationId,
        teamId,
      })
    } catch (error) {
      if (error instanceof DeepWaterAgentAccessError) {
        const status =
          error.code === DEEP_WATER_AGENT_ACCESS_ERROR_CODES.AGENT_NOT_FOUND
            ? 404
            : 409
        sendApiError(reply, status, error.code, error.message, undefined, error.details)
        return reply
      }
      throw error
    }

    const access = await getDeepWaterAgentAccess(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(DeepWaterAgentAccessResponseSchema.parse(access))
  })

  app.patch('/api/integrations/products/:productSlug/team-enablement', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    // DeepCRM has one switch, the team's CRM choice: never a second one here.
    if (params.productSlug === DEEP_CRM_PRODUCT_SLUG) {
      sendApiError(
        reply,
        409,
        'DEEP_CRM_ENABLED_THROUGH_CRM_SETTINGS',
        'DeepCRM is chosen as a team\'s CRM in Clients › CRM settings; that choice is what turns it on for agents.',
      )
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) return reply
    const body = parseInput(SetProductTeamEnablementRequestSchema, request.body, reply)
    if (!body) return reply

    const teamId = actorContext.tenant.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'TEAM_CONTEXT_REQUIRED', 'A team context is required')
      return reply
    }

    // DeepWater serializes each org/team transition with a PostgreSQL
    // transaction-scoped advisory lock. Connector state and the display toggle
    // mutate in that one transaction, so either both commit or both roll back.
    // Other products persist directly.
    const isDeepWater = params.productSlug === DEEP_WATER_PRODUCT_SLUG
    let enablement
    if (isDeepWater) {
      try {
        enablement = await setDeepWaterTeamEnablement(prisma, actorContext, {
          enabled: body.enabled,
          organizationId: actorContext.tenant.organizationId,
          teamId,
          userId: actorContext.actor.actorId,
        })
      } catch (error) {
        if (error instanceof LedgerDeepWaterMcpUrlUnsetError) {
          sendApiError(reply, 503, error.code, error.message)
          return reply
        }
        if (
          error instanceof LedgerAppApiKeyUnsetError
          || error instanceof LedgerIdentityConfigurationUnsetError
        ) {
          sendApiError(reply, 503, error.code, error.message)
          return reply
        }
        if (error instanceof LedgerDeepWaterCatalogUnavailableError) {
          sendApiError(reply, 503, error.code, error.message)
          return reply
        }
        if (error instanceof LedgerDeepWaterActiveRunsError) {
          sendApiError(reply, 409, error.code, error.message, undefined, error.details)
          return reply
        }
        if (error instanceof LedgerDeepWaterEnablementPersistenceError) {
          sendApiError(reply, 404, error.code, error.message)
          return reply
        }
        throw error
      }
    } else {
      enablement = await setProductTeamEnablement(prisma, {
        enabled: body.enabled,
        organizationId: actorContext.tenant.organizationId,
        productSlug: params.productSlug,
        teamId,
        userId: actorContext.actor.actorId,
      })
    }

    if (!enablement) {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }

    const products = await listIntegratedProducts(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    })
    const product = products.find((candidate) => candidate.slug === params.productSlug)
    if (!product) {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }

    const [withReadiness] = await withTeamReadiness([product], actorContext, teamId)
    return createApiResponse(IntegratedProductResponseSchema.parse(withReadiness))
  })
}

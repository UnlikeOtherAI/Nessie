import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmAgentToolsResponseSchema,
  DeepCrmToolGroupsResponseSchema,
  IntegratedProductResponseSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { NotificationRecipientDeps } from '@nessie/team-admin'
import { readUoaTeamName } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { syncDeepCrmTeam } from '../../services/deepcrm-activation.js'
import { loadDeepCrmAgentTools, loadDeepCrmToolGroups } from '../../services/deepcrm-agent-tools.js'
import { withDeepCrmReadiness } from '../../services/deepcrm-readiness.js'
import {
  DeepCrmSyncFailure,
  probeDeepCrmTeam,
  type DeepCrmProbeFn,
} from '../../services/deepcrm-sync.js'
import { listIntegratedProducts } from '../../services/integrations.js'
import { deepCrmConnectionFor } from '../comms/customer-read.js'
import type { RouteDeps } from '../types.js'
import {
  DeepCrmAgentToolsQuerySchema,
  DeepCrmSyncBodySchema,
  ProductSlugParamsSchema,
} from './route-schemas.js'

/**
 * DeepCRM's own product routes (docs/plans/2026-09-28-deepcrm-agent-tools):
 * Refresh and Sync as me on the app page and in Clients › CRM settings, the
 * member-safe read the agent's Access tab draws its DeepCRM sections from, and
 * the same rows by group for the app page's About tab.
 * The team switch is not here: it is the Clients CRM choice.
 */

const sendSyncFailure = (reply: FastifyReply, error: DeepCrmSyncFailure): FastifyReply => {
  switch (error.reason) {
    case 'not_team_crm':
      return sendApiError(reply, 409, 'DEEP_CRM_NOT_TEAM_CRM', error.message)
    case 'forbidden':
      return sendApiError(reply, 403, 'DEEP_CRM_SYNC_FORBIDDEN', error.message)
    case 'sign_in_required':
      // 403, never 401: the admin's client reads any 401 as an expired
      // session — a renewal on every press, and a sign-out when that fails —
      // while this is a sentence about DeepCRM for a session that is fine.
      return sendApiError(reply, 403, 'DEEPCRM_SIGN_IN_REQUIRED', error.message)
    case 'not_configured':
    case 'deepcrm_unreachable':
    case 'deployment_fault':
    case 'malformed_list':
      // The projection is untouched; the reason says which remedy applies.
      return sendApiError(reply, 503, 'DEEP_CRM_UNAVAILABLE', error.message, undefined, { reason: error.reason })
  }
}

/** The `deep-crm` products entry for the caller's team, with its `crm` block. */
const loadDeepCrmProduct = async (deps: RouteDeps, actorContext: AuthorizedActionContext, teamId: string) => {
  const products = await listIntegratedProducts(deps.prisma, {
    organizationId: actorContext.tenant.organizationId,
    teamId,
    userId: actorContext.actor.actorId,
  })
  const [product] = await withDeepCrmReadiness(
    deps.prisma,
    products.filter((candidate) => candidate.slug === DEEP_CRM_PRODUCT_SLUG),
    actorContext,
    { teamId, available: Boolean(deps.deepCrmMcpIdentity) },
  )
  return product ?? null
}

export const registerDeepCrmRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  // DeepCRM cannot be reached from a test; the route's probe is its seam.
  probe: DeepCrmProbeFn = probeDeepCrmTeam,
  notificationRecipientDeps: NotificationRecipientDeps = {},
  readTeamName: typeof readUoaTeamName = readUoaTeamName,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/api/integrations/products/:productSlug/sync', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.productSlug !== DEEP_CRM_PRODUCT_SLUG) {
      return sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
    }
    const body = parseInput(DeepCrmSyncBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) return sendApiError(reply, 400, 'TEAM_CONTEXT_REQUIRED', 'A team context is required')

    try {
      await syncDeepCrmTeam(prisma, {
        actorContext,
        teamId,
        adoptIdentity: body.adoptIdentity === true,
        connection: deepCrmConnectionFor(deps),
        requestId: request.id,
        probe,
        realtime: deps.realtimeHub,
        notificationRecipientDeps,
      })
    } catch (error) {
      if (error instanceof DeepCrmSyncFailure) return sendSyncFailure(reply, error)
      throw error
    }
    const product = await loadDeepCrmProduct(deps, actorContext, teamId)
    if (!product) return sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
    return createApiResponse(IntegratedProductResponseSchema.parse(product))
  })

  app.get('/api/integrations/products/:productSlug/agent-tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.productSlug !== DEEP_CRM_PRODUCT_SLUG) {
      return sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
    }
    const query = parseInput(DeepCrmAgentToolsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const tools = await loadDeepCrmAgentTools(prisma, actorContext, query.agentId, readTeamName)
    if (!tools) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return createApiResponse(DeepCrmAgentToolsResponseSchema.parse(tools))
  })

  // The About tab's groups: the Access tab's rows with no agent, for the session team.
  app.get('/api/integrations/products/:productSlug/tool-groups', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.productSlug !== DEEP_CRM_PRODUCT_SLUG) {
      return sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
    }
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId ?? null
    const groups = await loadDeepCrmToolGroups(prisma, actorContext, teamId, readTeamName)
    return createApiResponse(DeepCrmToolGroupsResponseSchema.parse(groups))
  })
}

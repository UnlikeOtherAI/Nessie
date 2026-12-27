import type { FastifyInstance } from 'fastify'
import { AgentModelOptionSchema } from '@nessie/schemas'
import { listSubscriptionModelOptions } from '@nessie/team-admin'
import { createApiResponse, parseInput } from '../lib/api.js'
import { listAgentSubscriptionOptions } from '../services/agent-funding-presentation.js'
import { listLocalInferenceModelOptions } from '../services/local-inference-model-options.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import type { RouteDeps } from './types.js'

export const registerAgentModelCatalogRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'isAgentAccessibleToActor'
    | 'subscriptionSecrets' | 'config' | 'personDisplays' | 'uoaAssuranceResolver' | 'humanAuthority'>,
): void => {
  const { prisma, requireActorContext } = deps
  app.get('/api/v1/agents/models', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = parseInput(AgentModelTeamQuerySchema, request.query, reply)
    if (!query) return reply

    const team = await resolveAgentModelTeam(deps, actorContext, reply, query.agentId)
    if (!team) return reply
    const { teamId } = team

    if (query.scope === 'private_create') {
      if (actorContext.actor.actorType !== 'user' || !teamId) return reply.code(403).send({
        error: { code: 'PRIVATE_OWNER_REQUIRED', message: 'Choose a team to create your private agent.' },
      })
      const [executor, subscriptions] = await Promise.all([
        listLocalInferenceModelOptions(prisma, { config: deps.config, humanAuthority: deps.humanAuthority,
          privateCreate: true,
          organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId }),
        listSubscriptionModelOptions(prisma, { cachedOnly: true,
          organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId }),
      ])
      const available = [...executor, ...subscriptions]
      return createApiResponse(AgentModelOptionSchema.array().parse(available))
    }

    // A person's own models only: their linked plans and the models on their
    // computers. The organisation's models are chosen by tier
    // (`GET /api/v1/inference/tiers`), never listed here as models.
    const effectiveUserId = actorContext.actionContext.effectiveUserId ?? actorContext.actor.actorId
    const organizationId = actorContext.tenant.organizationId
    const [localOptions, subscriptions] = await Promise.all([
      listLocalInferenceModelOptions(prisma, { humanAuthority: deps.humanAuthority,
        config: deps.config, agentId: query.agentId, organizationId, teamId, userId: effectiveUserId,
        localInferenceBindingId: team.localInferenceBindingId }),
      query.agentId
        ? listAgentSubscriptionOptions(prisma, actorContext, { ...team, agentId: query.agentId,
          subscriptionSecrets: deps.subscriptionSecrets }, deps)
        : listSubscriptionModelOptions(prisma, { organizationId, userId: effectiveUserId,
          subscriptionSecrets: deps.subscriptionSecrets }),
    ])
    return createApiResponse(AgentModelOptionSchema.array().parse([...localOptions, ...subscriptions]))
  })
}

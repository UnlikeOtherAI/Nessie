import type { FastifyInstance } from 'fastify'
import { AgentModelOptionSchema } from '@nessie/schemas'
import { listAgentModelOptionsForUser, ledgerAgentModelCatalogRequestHeaders } from '@nessie/team-admin'
import { createApiResponse, parseInput } from '../lib/api.js'
import { readAgentModelFunding } from '../services/agent-funding-presentation.js'
import { listLocalInferenceModelOptions } from '../services/local-inference-model-options.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import type { RouteDeps } from './types.js'

export const registerAgentModelCatalogRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  app.get('/api/agents/models', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = parseInput(AgentModelTeamQuerySchema, request.query, reply)
    if (!query) return reply

    const team = await resolveAgentModelTeam(deps, actorContext, reply, query.agentId)
    if (!team) return reply
    const { teamId } = team

    // Two independent sources: the deployment's Ledger catalogue and this
    // person's own linked subscriptions. A Ledger failure must not hide the
    // subscriptions — that would take away the one option still able to run —
    // so the composer resolves them separately and only reports the Ledger
    // error when it produced nothing at all.
    const effectiveUserId = actorContext.actionContext.effectiveUserId ?? actorContext.actor.actorId
    const [{ ledgerError, options }, localOptions] = await Promise.all([
      listAgentModelOptionsForUser(prisma, {
        subscriptionSecrets: deps.subscriptionSecrets,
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
        userId: effectiveUserId,
      }),
      listLocalInferenceModelOptions(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId,
        userId: effectiveUserId,
      }),
    ])
    if (ledgerError && options.length === 0 && localOptions.length === 0) {
      return reply.code(503).send({
        error: { code: ledgerError.code, message: ledgerError.message },
      })
    }
    if (query.agentId) {
      const agent = await prisma.agent.findUnique({ where: { id: query.agentId }, select: { systemManaged: true } })
      const funding = await readAgentModelFunding(prisma, actorContext, {
        agentId: query.agentId, systemManaged: agent?.systemManaged ?? false, teamId,
        subscriptionSecrets: deps.subscriptionSecrets,
      })
      const personal = funding.options
      const current = funding.current
      if (current && !personal.some((option) => option.modelSubscriptionId === current.modelSubscriptionId
        && option.model === current.model)) personal.push(current)
      return createApiResponse(AgentModelOptionSchema.array().parse([
        ...localOptions, ...options.filter((option) => option.source !== 'subscription'), ...personal,
      ]))
    }
    return createApiResponse(AgentModelOptionSchema.array().parse([...localOptions, ...options]))
  })

}

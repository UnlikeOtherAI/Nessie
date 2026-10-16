import type { FastifyInstance } from 'fastify'
import { AgentModelOptionSchema } from '@nessie/schemas'
import { listAgentModelOptionsForUser, listSubscriptionModelOptions,
  ledgerAgentModelCatalogRequestHeaders } from '@nessie/team-admin'
import { createApiResponse, parseInput } from '../lib/api.js'
import { readAgentModelFunding } from '../services/agent-funding-presentation.js'
import { listLocalInferenceModelOptions } from '../services/local-inference-model-options.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import type { RouteDeps } from './types.js'

export const registerAgentModelCatalogRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'isAgentAccessibleToActor'
    | 'subscriptionSecrets' | 'config' | 'ledgerIdentity'>,
): void => {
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

    if (query.scope === 'private_create') {
      if (actorContext.actor.actorType !== 'user' || !teamId) return reply.code(403).send({
        error: { code: 'PRIVATE_OWNER_REQUIRED', message: 'Choose a team to create your private agent.' },
      })
      const [executor, subscriptions] = await Promise.all([
        listLocalInferenceModelOptions(prisma, { config: deps.config, privateCreate: true,
          organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId }),
        listSubscriptionModelOptions(prisma, { cachedOnly: true,
          organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}) }),
      ])
      const available = [...executor, ...subscriptions]
      return createApiResponse(AgentModelOptionSchema.array().parse(available))
    }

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
        ...(effectiveUserId === actorContext.actor.actorId && actorContext.actionContext.uoaIdentity
          ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
      }),
      listLocalInferenceModelOptions(prisma, {
        config: deps.config, agentId: query.agentId,
        organizationId: actorContext.tenant.organizationId,
        teamId,
        userId: effectiveUserId,
      }),
    ])
    let available = [...localOptions, ...options]
    if (query.agentId) {
      const agent = await prisma.agent.findUnique({ where: { id: query.agentId }, select: { systemManaged: true } })
      const funding = await readAgentModelFunding(prisma, actorContext, {
        agentId: query.agentId, systemManaged: agent?.systemManaged ?? false, teamId,
        modelConfig: deps.config.model,
        subscriptionSecrets: deps.subscriptionSecrets,
      })
      const personal = funding.options
      const current = funding.current
      // A private Ledger choice is already among the team's options, or is
      // switched off there and named by the picker's unavailable notice.
      if (current?.source === 'subscription' && !personal.some((option) =>
        option.modelSubscriptionId === current.modelSubscriptionId && option.model === current.model)) {
        personal.push(current)
      }
      available = [
        ...localOptions, ...options.filter((option) => option.source !== 'subscription'), ...personal,
      ]
    }
    if (ledgerError && available.length === 0) {
      return reply.code(503).send({ error: { code: ledgerError.code, message: ledgerError.message } })
    }
    return createApiResponse(AgentModelOptionSchema.array().parse(available))
  })

}

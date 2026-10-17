import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentModelFundingSchema, SetAgentModelFundingSchema } from '@nessie/schemas'
import {
  assignAgentModelFunding, AgentModelSelectionError, ledgerAgentModelCatalogRequestHeaders,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readAgentModelFunding } from '../services/agent-funding-presentation.js'
import { emitAuditEvent } from '../services/audit.js'
import { sendAgentManagementError, sendAgentModelCatalogError } from './agent-route-errors.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ id: z.string().uuid() })
const Query = z.object({ teamId: z.string().uuid().optional() }).strict()

export const registerAgentModelFundingRoutes = (app: FastifyInstance, deps: Pick<RouteDeps,
  'prisma' | 'requireActorContext' | 'isAgentAccessibleToActor' | 'config'
  | 'subscriptionSecrets' | 'ledgerIdentity'>): void => {
  const readTarget = async (request: Parameters<RouteDeps['requireActorContext']>[0],
    reply: Parameters<RouteDeps['requireActorContext']>[1]) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return null
    const params = parseInput(Params, request.params, reply)
    const query = parseInput(Query, request.query, reply)
    if (!params || !query) return null
    const agent = await deps.prisma.agent.findFirst({ where: { id: params.id, deletedAt: null,
      OR: [{ organizationId: actor.tenant.organizationId }, { organizationId: null, systemManaged: true }] },
      select: { id: true, systemManaged: true, teamId: true } })
    if (!agent || (!agent.systemManaged && !await deps.isAgentAccessibleToActor(actor, agent.id))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return null
    }
    const selectedTeamId = actor.tenant.teamId ?? null
    const uoaIdentity = actor.actionContext.uoaIdentity
    const organization = await deps.prisma.organization.findUnique({
      where: { id: actor.tenant.organizationId }, select: { externalOrgId: true },
    })
    const uoaBound = Boolean(organization?.externalOrgId)
    if (uoaBound && (!uoaIdentity || !selectedTeamId)) {
      sendApiError(reply, 503, 'UOA_AUTHORITY_UNAVAILABLE', 'Your current team could not be verified.')
      return null
    }
    if ((query.teamId && query.teamId !== selectedTeamId)
      || (!agent.systemManaged && agent.teamId && agent.teamId !== selectedTeamId)) {
      sendApiError(reply, 404, 'TEAM_NOT_FOUND', 'Team not found')
      return null
    }
    // Built-ins may live in a private home team; their funding view still
    // answers only for the caller's selected team.
    const teamId = selectedTeamId ?? (agent.systemManaged ? null : agent.teamId)
    if (teamId && !await deps.prisma.team.findFirst({ where: {
      id: teamId, project: { organizationId: actor.tenant.organizationId },
    }, select: { id: true } })) {
      sendApiError(reply, 404, 'TEAM_NOT_FOUND', 'Team not found')
      return null
    }
    return { actor, agent, teamId }
  }
  app.get('/api/agents/:id/model-funding', async (request, reply) => {
    const target = await readTarget(request, reply)
    if (!target) return reply
    return createApiResponse(AgentModelFundingSchema.parse(await readAgentModelFunding(deps.prisma,
      target.actor, { agentId: target.agent.id, systemManaged: target.agent.systemManaged,
        modelConfig: deps.config.model,
        teamId: target.teamId, subscriptionSecrets: deps.subscriptionSecrets })))
  })
  app.put('/api/agents/:id/model-funding', async (request, reply) => {
    const target = await readTarget(request, reply)
    if (!target) return reply
    const body = parseInput(SetAgentModelFundingSchema, request.body, reply)
    if (!body) return reply
    try {
      await assignAgentModelFunding(deps.prisma, { ...body, actor: target.actor,
        agentId: target.agent.id, config: deps.config.model, personalInferenceConfig: deps.config,
        subscriptionSecrets: deps.subscriptionSecrets,
        teamId: target.teamId,
        ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
        requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
          actorContext: target.actor, ledgerIdentity: deps.ledgerIdentity,
        }) })
      await emitAuditEvent(deps.prisma, { actorContext: target.actor,
        action: 'agent.updated',
        outcome: 'success', resourceId: target.agent.id, resourceType: 'agent',
        metadata: { fundingAction: body.selection ? 'assigned' : 'revoked', privateSelection: target.agent.systemManaged } })
      return createApiResponse(AgentModelFundingSchema.parse(await readAgentModelFunding(deps.prisma,
        target.actor, { agentId: target.agent.id, systemManaged: target.agent.systemManaged,
          modelConfig: deps.config.model,
          teamId: target.teamId, subscriptionSecrets: deps.subscriptionSecrets })))
    } catch (error) {
      // A built-in's private Ledger choice is checked against the live catalogue.
      if (sendAgentModelCatalogError(reply, error)) return reply
      // A built-in's private local choice is activated through the Designer's one commit.
      if (sendAgentManagementError(reply, error)) return reply
      if (!(error instanceof AgentModelSelectionError)) throw error
      sendApiError(reply, 409, error.code, error.message)
      return reply
    }
  })
}

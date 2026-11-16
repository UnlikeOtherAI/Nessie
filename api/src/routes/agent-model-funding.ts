import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AGENT_MODEL_TIER_ERROR_CODES, AgentModelFundingSchema, SetAgentModelFundingSchema } from '@nessie/schemas'
import {
  AGENT_MODEL_SELECTION_ERROR_CODES, assignAgentModelFunding, AgentModelSelectionError,
  ledgerAgentModelCatalogRequestHeaders,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readAgentModelFunding } from '../services/agent-funding-presentation.js'
import { emitAuditEvent } from '../services/audit.js'
import { sendAgentManagementError } from './agent-route-errors.js'
import type { RouteDeps } from './types.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentNotFound, AgentPageReadRefusal, type AgentPageRead } from '../services/agent-page-read.js'

const MODEL_CHOICE_REFUSALS: ReadonlySet<string> = new Set([
  ...Object.values(AGENT_MODEL_TIER_ERROR_CODES), AGENT_MODEL_SELECTION_ERROR_CODES.CONFLICT,
])

const Params = z.object({ id: z.string().uuid() })
const Query = z.object({ teamId: z.string().uuid().optional() }).strict()

export const readAgentFunding = async (deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, read?: AgentPageRead) => {
  const agent = await deps.prisma.agent.findFirst({ where: { id: agentId, deletedAt: null,
    OR: [{ organizationId: actor.tenant.organizationId }, { organizationId: null, systemManaged: true }] },
    select: { id: true, systemManaged: true, teamId: true } })
  if (!agent || (!agent.systemManaged
    && !await (read?.accessible() ?? deps.isAgentAccessibleToActor(actor, agentId)))) return agentNotFound()
  const teamId = agent.teamId ?? actor.tenant.teamId ?? null
  if (teamId && !await deps.prisma.team.findFirst({ where: {
    id: teamId, project: { organizationId: actor.tenant.organizationId },
  }, select: { id: true } })) {
    throw new AgentPageReadRefusal({ status: 404, code: 'TEAM_NOT_FOUND', message: 'Team not found' })
  }
  return AgentModelFundingSchema.parse(await readAgentModelFunding(deps.prisma, actor, {
    agentId, systemManaged: agent.systemManaged, teamId, subscriptionSecrets: deps.subscriptionSecrets,
  }, deps))
}

export const registerAgentModelFundingRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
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
    const teamId = agent.teamId ?? query.teamId ?? actor.tenant.teamId ?? null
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
        teamId: target.teamId, subscriptionSecrets: deps.subscriptionSecrets }, deps)))
  })
  app.put('/api/agents/:id/model-funding', async (request, reply) => {
    const target = await readTarget(request, reply)
    if (!target) return reply
    const body = parseInput(SetAgentModelFundingSchema, request.body, reply)
    if (!body) return reply
    try {
      await assignAgentModelFunding(deps.prisma, { ...body, actor: target.actor,
        agentId: target.agent.id, config: deps.config.model, personalInferenceConfig: deps.config,
          humanAuthority: deps.humanAuthority,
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
          teamId: target.teamId, subscriptionSecrets: deps.subscriptionSecrets }, deps)))
    } catch (error) {
      // A built-in's private local choice is activated through the Designer's one commit.
      if (sendAgentManagementError(reply, error)) return reply
      if (!(error instanceof AgentModelSelectionError)) throw error
      // A choice the rules refuse is the request's fault; a changed assignment is a conflict.
      sendApiError(reply, MODEL_CHOICE_REFUSALS.has(error.code) ? 400 : 409, error.code, error.message)
      return reply
    }
  })
}

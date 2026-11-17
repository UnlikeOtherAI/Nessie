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
import { agentNotFound, AgentPageReadRefusal, type AgentPageRead } from './agent-page-read.js'

const MODEL_CHOICE_REFUSALS: ReadonlySet<string> = new Set([
  ...Object.values(AGENT_MODEL_TIER_ERROR_CODES), AGENT_MODEL_SELECTION_ERROR_CODES.CONFLICT,
])

const Params = z.object({ id: z.string().uuid() })
const Query = z.object({ teamId: z.string().uuid().optional() }).strict()

export const readAgentFundingTarget = async (deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, queryTeamId?: string, read?: AgentPageRead) => {
  const agent = await (read?.agentFacts() ?? deps.prisma.agent.findFirst({ where: { id: agentId, deletedAt: null,
    OR: [{ organizationId: actor.tenant.organizationId }, { organizationId: null, systemManaged: true }] },
    select: { id: true, systemManaged: true, teamId: true } }))
  if (!agent || (!agent.systemManaged
    && !await (read?.accessible() ?? deps.isAgentAccessibleToActor(actor, agentId)))) return agentNotFound()
  const teamId = agent.teamId ?? queryTeamId ?? actor.tenant.teamId ?? null
  if (teamId && !(read ? (await read.fundingFacts()).teamExists : await deps.prisma.team.findFirst({ where: {
    id: teamId, project: { organizationId: actor.tenant.organizationId },
  }, select: { id: true } }))) {
    throw new AgentPageReadRefusal({ status: 404, code: 'TEAM_NOT_FOUND', message: 'Team not found' })
  }
  return { actor, agent, teamId }
}

export const readAgentFunding = async (deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, read?: AgentPageRead) => {
  const { agent, teamId } = await readAgentFundingTarget(deps, actor, agentId, undefined, read)
  return AgentModelFundingSchema.parse(await readAgentModelFunding(deps.prisma, actor, {
    agentId, systemManaged: agent.systemManaged, teamId, subscriptionSecrets: deps.subscriptionSecrets,
    ...(read ? { agent: await read.agentFacts(), prepared: await read.fundingFacts() } : {}),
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
    try { return await readAgentFundingTarget(deps, actor, params.id, query.teamId) }
    catch (error) {
      if (!(error instanceof AgentPageReadRefusal)) throw error
      const failure = error.failure
      sendApiError(reply, failure.status, failure.code, failure.message)
      return null
    }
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

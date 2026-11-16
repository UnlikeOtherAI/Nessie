import { projectAgentLocalInferenceAvailabilities } from '../services/local-inference-availability.js'
import { hydrateAgentOwnerNames } from '../services/agent-owner-display.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { readPreparedActorHumanEntitlements } from '@nessie/runtime'
import { agentActivityChannelWhere, findEntitledAgent, listAgentsForUser, listAgentsPage, prepareAgentEntitlementScope } from '@nessie/team-admin'
import { AgentCatalogueRecordSchema, AgentListRowSchema, AgentRecordSchema, PaginationParamsSchema, isAdminActor } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export const registerAgentIndexRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  // Identity-only tombstones keep historical references named without making
  // retired agents selectable or exposing another team's private agents.
  app.get('/api/agents/retired-identities', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const scope = await prepareAgentEntitlementScope(prisma, {
      organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
      userId: actor.actor.actorId, sourceActor: actor, includeUnbound: isAdminActor(actor),
    })
    if (!scope) return sendApiError(reply, 403, 'FORBIDDEN', 'Your team access is not active.')
    const rows = await prisma.agent.findMany({ where: {
      organizationId: scope.organizationId, teamId: scope.teamId, deletedAt: { not: null },
      OR: [{ ownerUserId: scope.userId }, { visibility: 'team', ...(scope.includeUnbound ? {} : { OR: [
        { messages: { some: { thread: { channel: agentActivityChannelWhere(scope) } } } },
        { conversationThreads: { some: { channel: agentActivityChannelWhere(scope) } } },
      ] }) }],
    }, select: { id: true } })
    return createApiResponse(rows.map(row => row.id))
  })
  // The detail page needs one record. Reading the entire entitled catalogue
  // made a phone wait for every agent's bindings, latest run and message before
  // it could show the selected agent, and one failed list read blanked the page.
  // Use exactly the list's entitlement and projection for this id.
  app.get('/api/agents/:agentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(z.object({ agentId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    const agent = await findEntitledAgent(prisma, params.agentId, {
      userId: actorContext.actor.actorId,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      includeUnbound: isAdminActor(actorContext),
      includeSystemManaged: true,
      sourceActor: actorContext,
    })
    if (!agent) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return createApiResponse(AgentRecordSchema.parse(agent))
  })

  app.get('/api/agents', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    // Owner OR admin: an admin manages everything they can see, so narrowing
    // the list to bound agents for them hid exactly the agents they are
    // entitled to place. The route that acts on the list agrees (the binding
    // routes below take `requireOrgAdmin`), which is the pairing Rule zero
    // asks for — a picker must offer what the route accepts.
    const isOrganizationAdmin = isAdminActor(actorContext)
    // `?scope=all` opts the Agents page into the read-only system tier (the
    // Personal Assistant and other `systemManaged` agents) so it can group them
    // under its Personal / Global tabs. Every other caller omits it and gets the
    // unchanged non-system list.
    const includeSystemManaged =
      (request.query as { scope?: string }).scope === 'all'
    const listQuery = parseInput(PaginationParamsSchema.extend({
      // `all` is the one list; the three tab values stay for an admin bundle
      // from before it, which a deploy keeps serving for a while.
      listTab: z.enum(['all', 'mine', 'shared', 'built-in']).optional(),
      projection: z.literal('list-row').optional(),
      // A search box over two field values, matched in the database.
      q: z.string().trim().max(80).optional(),
    }), request.query, reply)
    if (!listQuery) return reply
    if (listQuery.listTab) {
      const page = await listAgentsPage(prisma, {
        userId: actorContext.actor.actorId, organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant), includeUnbound: isOrganizationAdmin,
        includeSystemManaged: true, sourceActor: actorContext,
      }, listQuery.listTab, { ...listQuery, q: listQuery.q || undefined,
        catalogue: listQuery.projection !== 'list-row' }, readPreparedActorHumanEntitlements(actorContext))
      const owners = await hydrateAgentOwnerNames(deps, actorContext, page.data, listQuery.projection === 'list-row')
      if (listQuery.listTab !== 'all' || listQuery.projection !== 'list-row') {
        return createApiResponse(AgentCatalogueRecordSchema.array().parse(owners), page.meta)
      }
      const availability = await projectAgentLocalInferenceAvailabilities(prisma, {
        entitledAgents: 'availabilityAgents' in page ? page.availabilityAgents : undefined,
        agentIds: owners.filter(row => row.provider === 'local/ollama' || row.provider === 'executor/chatgpt'
          || row.localInferenceBindingId || row.systemManaged).map(row => row.id),
        organizationId: actorContext.tenant.organizationId,
        callerUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null,
        selectedTeamId: selectedTeamIdOf(actorContext.tenant), config: deps.config, humanAuthority: deps.humanAuthority,
      })
      const rows = owners.map(row => ({ ...row,
        ...(availability[row.id] ? { availability: availability[row.id] } : {}),
      }))
      return createApiResponse(AgentListRowSchema.array().parse(rows), page.meta)
    }
    const agents = await listAgentsForUser(
      prisma,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      isOrganizationAdmin,
      // The shell's catalogue on every page: catalogue rows, without activity
      // probes or instructions. What shows those reads the agent's record.
      includeSystemManaged, actorContext, { activity: false, instructions: false },
    )
    return createApiResponse(AgentCatalogueRecordSchema.array().parse(
      await hydrateAgentOwnerNames(deps, actorContext, agents)))
  })

}

import { scalarQuery } from '../lib/request-input.js'
import { hydrateAgentOwnerNames } from '../services/agent-owner-display.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { canUseTeamSection, selectedTeamIdOf } from '@nessie/db'
import { agentActivityChannelWhere, findEntitledAgent, listAgentsForUser, listAgentsPage, prepareAgentEntitlementScope } from '@nessie/team-admin'
import { AgentRecordSchema, allowedTeamSections, PaginationParamsSchema, isAdminActor } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { requestAdmissionFactsOf } from '../services/request-admission-cache.js'
import type { RouteDeps } from './types.js'

// Conversation pickers need identities and channel bindings even when Admin is closed.
const channelAgentSchema = AgentRecordSchema.pick({
  id: true, name: true, role: true, status: true, visibility: true, lastActivityAt: true, todosEnabled: true,
  createdAt: true, updatedAt: true, channelIds: true, teamId: true, dmAddressable: true, surfacePolicy: true,
  homeChannelId: true, agentKind: true, systemManaged: true, systemSlug: true, ownerUserId: true,
  avatarAttachmentId: true, avatarBackgroundColor: true,
})

export const registerAgentIndexRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  // Identity-only tombstones keep historical references named without making
  // retired agents selectable or exposing another team's private agents.
  app.get('/api/v1/agents/retired-identities', async (request, reply) => {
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
  app.get('/api/v1/agents/:agentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(z.object({ agentId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    const admitted = requestAdmissionFactsOf(actorContext)
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const admittedMatches = admitted && admitted.teamId === teamId && admitted.userId === actorContext.actor.actorId
    const [agent, adminSection] = await Promise.all([
      findEntitledAgent(prisma, params.agentId, {
        userId: actorContext.actor.actorId,
        organizationId: actorContext.tenant.organizationId,
        teamId,
        includeUnbound: isAdminActor(actorContext),
        includeSystemManaged: true,
        sourceActor: actorContext,
        ...(admittedMatches ? { viewerIsGuest: admitted.isGuest, externalOrgId: admitted.externalOrgId } : {}),
      }),
      admittedMatches
        ? Promise.resolve(allowedTeamSections(admitted.teamSectionPolicy).includes('admin'))
        : canUseTeamSection(prisma, actorContext, 'admin'),
    ])
    if (!agent) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    const schema = adminSection ? AgentRecordSchema : channelAgentSchema
    return createApiResponse(schema.parse(agent))
  })

  app.get('/api/v1/agents', async (request, reply) => {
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
      scalarQuery.parse(request.query).scope === 'all'
    const listQuery = parseInput(PaginationParamsSchema.extend({
      listTab: z.enum(['mine', 'shared', 'built-in']).optional(),
    }), request.query, reply)
    if (!listQuery) return reply
    const admitted = requestAdmissionFactsOf(actorContext)
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const admittedMatches = admitted && admitted.teamId === teamId && admitted.userId === actorContext.actor.actorId
    const adminSection = admittedMatches
      ? allowedTeamSections(admitted.teamSectionPolicy).includes('admin')
      : await canUseTeamSection(prisma, actorContext, 'admin')
    if (listQuery.listTab) {
      if (!adminSection) return sendApiError(reply, 403, 'TEAM_SECTION_DENIED', 'Admin is unavailable in this team.')
      const page = await listAgentsPage(prisma, {
        userId: actorContext.actor.actorId, organizationId: actorContext.tenant.organizationId,
        teamId, includeUnbound: isOrganizationAdmin,
        includeSystemManaged: true, sourceActor: actorContext,
        ...(admittedMatches ? { viewerIsGuest: admitted.isGuest, externalOrgId: admitted.externalOrgId } : {}),
      }, listQuery.listTab, listQuery)
      const owners = await hydrateAgentOwnerNames(deps, actorContext, page.data)
      return createApiResponse(AgentRecordSchema.array().parse(owners), page.meta)
    }
    const agents = await listAgentsForUser(
      prisma,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      teamId,
      isOrganizationAdmin,
      includeSystemManaged,
      actorContext,
      admittedMatches ? { viewerIsGuest: admitted.isGuest, externalOrgId: admitted.externalOrgId } : undefined,
    )
    if (!adminSection) return createApiResponse(channelAgentSchema.array().parse(agents))
    return createApiResponse(AgentRecordSchema.array().parse(await hydrateAgentOwnerNames(deps, actorContext, agents)))
  })

}

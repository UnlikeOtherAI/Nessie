import { hydrateAgentOwnerNames } from '../services/agent-owner-display.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { listAgentsForUser, listAgentsPage } from '@nessie/team-admin'
import { AgentRecordSchema, PaginationParamsSchema, isAdminActor } from '@nessie/schemas'
import { createApiResponse, parseInput } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export const registerAgentIndexRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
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
      listTab: z.enum(['mine', 'shared', 'built-in']).optional(),
    }), request.query, reply)
    if (!listQuery) return reply
    if (listQuery.listTab) {
      const page = await listAgentsPage(prisma, {
        userId: actorContext.actor.actorId, organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant), includeUnbound: isOrganizationAdmin,
        includeSystemManaged: true, sourceActor: actorContext,
      }, listQuery.listTab, listQuery)
      const owners = await hydrateAgentOwnerNames(deps, actorContext, page.data)
      return createApiResponse(AgentRecordSchema.array().parse(owners), page.meta)
    }
    const agents = await listAgentsForUser(
      prisma,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      isOrganizationAdmin,
      includeSystemManaged, actorContext,
    )
    return createApiResponse(AgentRecordSchema.array().parse(await hydrateAgentOwnerNames(deps, actorContext, agents)))
  })

}

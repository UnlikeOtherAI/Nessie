import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { selectedTeamIdOf } from '@nessie/db'
import { findEntitledAgent, listAgentDirectory, listAgentsForUser, listAgentsPage } from '@nessie/team-admin'
import { AgentDirectoryRecordSchema, AgentRecordSchema, PaginationParamsSchema, isAdminActor } from '@nessie/schemas'
import { createApiResponse, parseInput, parseOutput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import { agentDirectoryScope } from '../services/agent-directory-reader.js'

type AgentIndexDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor'> & {
  /** Same scoped UOA transport as admission; production uses the canonical defaults. */
  entitlementReadDeps?: ResolveLiveEntitlementsDeps
}

export const registerAgentIndexRoutes = (app: FastifyInstance, deps: AgentIndexDeps): void => {
  const { prisma, requireActorContext } = deps
  app.get('/api/agents/directory', { config: { reuseUoaRead: true } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const scope = await agentDirectoryScope(prisma, actor, deps.entitlementReadDeps)
    if (!scope) return sendApiError(reply, 403, 'AGENT_DIRECTORY_FORBIDDEN', 'Agent directory is not available')
    return createApiResponse(parseOutput(AgentDirectoryRecordSchema.array(), await listAgentDirectory(prisma, scope)))
  })

  app.get('/api/agents/:agentId', { config: { reuseUoaRead: true } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ agentId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    const scope = await agentDirectoryScope(prisma, actor, deps.entitlementReadDeps)
    const agent = scope ? await findEntitledAgent(prisma, params.agentId, scope) : null
    if (!agent) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return createApiResponse(parseOutput(AgentRecordSchema, agent))
  })

  app.get('/api/agents', { config: { reuseUoaRead: true } }, async (request, reply) => {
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
    const listQuery = parseInput(PaginationParamsSchema.extend({
      scope: z.enum(['all', 'visible']).optional(),
      listTab: z.enum(['mine', 'shared', 'built-in']).optional(),
    }), request.query, reply)
    if (!listQuery) return reply
    const includeSystemManaged = listQuery.scope === 'all'
    if (listQuery.listTab) {
      if (!deps.requireUserActor(actorContext, reply)) return reply
      const scope = await agentDirectoryScope(prisma, actorContext, deps.entitlementReadDeps)
      if (!scope) return sendApiError(reply, 403, 'AGENT_DIRECTORY_FORBIDDEN', 'Agent directory is not available')
      const page = await listAgentsPage(prisma, scope, listQuery.listTab, listQuery)
      return createApiResponse(parseOutput(AgentDirectoryRecordSchema.array(), page.data), page.meta)
    }
    const agents = await listAgentsForUser(
      prisma,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      isOrganizationAdmin,
      includeSystemManaged,
    )
    return createApiResponse(parseOutput(AgentRecordSchema.array(), agents))
  })

}

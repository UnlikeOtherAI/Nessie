import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { canReadSpace } from '@nessie/knowledge'
import { resolveAgentDeletion } from '@nessie/team-admin'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import { agentRealtimeScopes } from '@nessie/db'
import { parseAgentId } from '@nessie/schemas'

import { sendApiError } from '../lib/api.js'
import { deleteAgent } from '../services/agent-delete.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

/**
 * `DELETE /api/v1/agents/:agentId`.
 *
 * Before this existed, the members popup offered a one-tap "duplicate" that
 * created an agent no UI and no endpoint could remove; one such row had to be
 * deleted straight out of the production database. A create with no delete is
 * the unreachable-capability defect Rule zero names, pointed the other way.
 *
 * Its own module because `routes/agents.ts` is long past the file-size cap, and
 * because the revocation this triggers is a subsystem rather than a handler.
 */
export const registerAgentDeleteRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub, requireActorContext, requireUserActor } = deps

  app.get('/api/v1/agents/:agentId/deletion-documents', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    const admission = await resolveAgentDeletion(prisma, actor, agentId)
    if (admission.kind === 'not_found') return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    if (admission.kind === 'refused') return sendApiError(reply, 403, admission.code, admission.message)
    const { provider, buildViewer } = createKnowledgeAccess(deps)
    const viewer = await buildViewer(actor)
    const homes = await prisma.knowledgeSpace.findMany({
      where: { organizationId: actor.tenant.organizationId, ownerAgentId: agentId, deletedAt: null },
      select: { id: true, name: true }, orderBy: { id: 'asc' },
    })
    const spaces = []
    for (const home of homes) {
      const space = await provider.getSpace(actor.tenant.organizationId, home.id)
      if (!space || !canReadSpace(space, viewer)) {
        return sendApiError(reply, 403, 'AGENT_DOCUMENTS_UNREADABLE', 'Some agent documents cannot be downloaded.')
      }
      const pageCount = await prisma.knowledgePage.count({ where: {
        organizationId: actor.tenant.organizationId, spaceId: home.id, deletedAt: null, status: { not: 'archived' },
      } })
      spaces.push({ ...home, pageCount })
    }
    return { data: spaces }
  })

  app.delete('/api/v1/agents/:agentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { agentId } = routeParams(request.params, 'agentId')
    if (scalarQuery.parse(request.query).deleteDocuments !== 'true') {
      return sendApiError(reply, 409, 'AGENT_DOCUMENT_DELETE_CONFIRMATION_REQUIRED',
        'Reload Nessie before deleting this agent and its document folders.')
    }
    const outcome = await deleteAgent(prisma, actorContext, agentId)

    if (outcome.kind === 'not_found') {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    if (outcome.kind === 'refused') {
      // Every refusal here is a 403 and carries its own code, so the client can
      // tell "this agent is Nessie's own" (`SYSTEM_AGENT_IMMUTABLE`) from "it is
      // somebody else's" without reading the sentence. The agent's existence is
      // already known to the caller — it was in their list — so there is
      // nothing a 404 would protect. That holds only inside the selected team:
      // another team's agent never gets here, it is the 404 above.
      sendApiError(reply, 403, outcome.code, outcome.message)
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'agent.deleted',
      resourceId: outcome.agentId,
      resourceType: 'agent',
      outcome: 'success',
    })

    // `agent.updated`, deliberately, and not a new `agent.deleted` kind. The
    // client's handler for it invalidates the whole agent cache, so the row
    // disappears from the list without a refresh — which is all a delete needs.
    // Introducing a realtime kind is a mixed-version deploy hazard: a replica
    // still running the previous build receives a payload whose event it does
    // not know, and this estate has twice taken an outage from exactly that.
    // The agent's team, never the whole organisation (`agentRealtimeScopes`).
    await realtimeHub.publishWs(
      await agentRealtimeScopes(prisma, {
        agentId: outcome.agentId, organizationId: actorContext.tenant.organizationId,
      }),
      { data: { agentId: parseAgentId(outcome.agentId) }, event: 'agent.updated' },
    )

    return reply.code(204).send()
  })
}

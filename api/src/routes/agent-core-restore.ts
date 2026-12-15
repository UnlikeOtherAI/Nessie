import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { KnowledgeConflictError, restoreArchivedAgentCoreDocument } from '@nessie/knowledge'
import { RestoreAgentCoreDocumentBodySchema } from '@nessie/schemas'
import { parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { sendAgentEditAuthorityError } from './agent-route-errors.js'
import type { RouteDeps } from './types.js'

export const registerAgentCoreRestoreRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/v1/agents/:agentId/core-documents/restore', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (actor.actor.actorType !== 'user') return sendApiError(reply, 403,
      'AGENT_CORE_RESTORE_HUMAN_REQUIRED', 'A person must explicitly restore this required file.')
    const input = parseInput(RestoreAgentCoreDocumentBodySchema, request.body, reply)
    if (!input) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    if (!await deps.isAgentAccessibleToActor(actor, agentId)) {
      return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    }
    try {
      const restored = await restoreArchivedAgentCoreDocument(deps.prisma, { ...input, agentId,
        organizationId: actor.tenant.organizationId,
        actor: { sourceActor: actor, userId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
          teamId: actor.tenant.teamId, uoaIdentity: actor.actionContext.uoaIdentity } })
      if (restored) await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'kb.page.updated',
        resourceType: 'knowledge_page', resourceId: input.pageId, outcome: 'success',
        metadata: { restoredRequiredRole: input.role, publishedVersionId: input.expectedPublishedVersionId } })
      return reply.code(204).send()
    } catch (error) {
      if (sendAgentEditAuthorityError(reply, error)) return reply
      if (error instanceof KnowledgeConflictError) return sendApiError(reply, 409,
        'AGENT_CORE_RESTORE_CONFLICT', error.message)
      throw error
    }
  })
}

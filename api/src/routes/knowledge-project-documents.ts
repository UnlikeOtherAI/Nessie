import type { FastifyInstance } from 'fastify'
import { ensureProjectDocumentsSpace } from '@nessie/knowledge'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  attachSpaceEnvelope,
  canViewerReachProject,
  createKnowledgeAccess,
  requireKnowledgePolicy,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'

const ProjectParamsSchema = z.object({ projectId: z.string().uuid() })

/** Create a project's Documents space when an entitled person opens it. */
export const registerKnowledgeProjectDocumentRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  const { prisma, requireActorContext } = deps
  const { provider, buildViewer } = createKnowledgeAccess(deps)

  app.post('/api/knowledge-base/projects/:projectId/documents', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(ProjectParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const decision = await requireKnowledgePolicy(
      deps,
      actorContext,
      reply,
      'knowledge_space',
      'create',
    )
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const project = await prisma.project.findFirst({
      where: {
        id: params.projectId,
        organizationId: actorContext.tenant.organizationId,
        deletedAt: null,
      },
      select: { id: true },
    })
    // Same 404 as `recent-pages`: an inaccessible project is not confirmed.
    if (!project || !canViewerReachProject(viewer, params.projectId)) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const { spaceId, created } = await ensureProjectDocumentsSpace(prisma, {
      organizationId: actorContext.tenant.organizationId,
      projectId: params.projectId,
      actorId: actorContext.actor.actorId,
    })
    const space = await provider.getSpace(actorContext.tenant.organizationId, spaceId)
    if (!space) {
      sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
      return reply
    }
    if (created) {
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.space.created',
        resourceType: 'knowledge_space',
        resourceId: spaceId,
        outcome: 'success',
        metadata: { name: space.name, projectDocuments: true },
        ...requestIds(request),
      })
    }
    return createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext))
  })
}

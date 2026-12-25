import type { FastifyInstance } from 'fastify'
import { isHtmlFilePage, readPageSteps } from '@nessie/knowledge'
import { PageStepsSchema } from '@nessie/schemas'
import { createApiResponse, parseOutput, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import { requireKnowledgePolicy, type createKnowledgeAccess, type KnowledgeRouteDeps } from './knowledge-base-access.js'

/** Where Undo and Redo lead in an HTML file or a wireframe: the two kinds a person designs by asking. */
export const registerKnowledgePageStepsRoute = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  { accessPageSpace, buildDisclosureViewer, buildViewer, provider }: ReturnType<typeof createKnowledgeAccess>,
): void => {
  app.get('/api/v1/knowledge/pages/:pageId/steps', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit'))) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const { organizationId } = actorContext.tenant
    const page = await provider.getPage(organizationId, pageId)
    if (!page || !(page.kind === 'package' || isHtmlFilePage(page))) {
      return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    }
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'write', reply))) return reply
    const steps = await readPageSteps(deps.prisma, {
      disclosureViewer: buildDisclosureViewer(viewer), organizationId, pageId: page.id,
    })
    return reply.header('Cache-Control', 'private, no-store')
      .send(createApiResponse(parseOutput(PageStepsSchema, steps)))
  })
}

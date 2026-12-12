import type { FastifyInstance } from 'fastify'
import { listBacklinks } from '@nessie/knowledge'
import { z } from 'zod'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import {
  createKnowledgeAccess,
  requireKnowledgePolicy,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'

const PageParamsSchema = z.object({ pageId: NonEmptyStringSchema })

// Read-only wikilink surface for a page: who explicitly links to it (backlinks).
// Split out from knowledge-base.ts (already at the 500-line file cap),
// mirroring the knowledge-librarian.ts precedent.
export const registerKnowledgeLinkRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  const { requireActorContext } = deps
  const { provider, buildViewer, accessPageSpace, filterReadablePages } = createKnowledgeAccess(deps)

  const filterVersionReadableRows = async <T extends { pageId: string }>(
    organizationId: string,
    viewer: Parameters<typeof filterReadablePages>[0],
    rows: readonly T[],
  ): Promise<T[]> => {
    const pages = (await Promise.all(rows.map((row) =>
      provider.getPage(organizationId, row.pageId))))
      .filter((page): page is NonNullable<typeof page> => page !== null)
    const ids = new Set((await filterReadablePages(viewer, pages)).map((page) => page.id))
    return rows.filter((row) => ids.has(row.pageId))
  }

  app.get('/pages/:pageId/backlinks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const params = parseInput(PageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { pageId } = params
    const organizationId = actorContext.tenant.organizationId
    const page = await provider.getPage(organizationId, pageId)
    if (!page) {
      return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    }
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    const data = await listBacklinks(deps.prisma, { organizationId, pageId, viewer })
    return createApiResponse(await filterVersionReadableRows(organizationId, viewer, data))
  })
}

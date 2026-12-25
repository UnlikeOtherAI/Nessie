import type { FastifyInstance } from 'fastify'
import { LIVE_DRAFT_SILENCE_MS, LiveDraftSnapshotSchema, type LiveDraftResponse } from '@nessie/schemas'
import { createApiResponse } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import { requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import type { KnowledgePresenceRouteContext } from './knowledge-presence.js'

/**
 * What is being written into the page right now, for whoever joins its live
 * lane in the middle or misses a frame. Behind the same read gate as the lane
 * itself. A row nobody has written to lately belongs to a writer that died, so
 * it is not shown while it waits for the sweep.
 *
 * docs/standards/live-document-streaming.md, "The page's live draft"
 */
export const registerKnowledgeLiveDraftRoute = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  { openPage }: KnowledgePresenceRouteContext,
): void => {
  app.get('/api/v1/knowledge/pages/:pageId/live-draft', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    const row = await deps.prisma.knowledgePageLiveDraft.findFirst({
      where: { pageId, organizationId: actorContext.tenant.organizationId,
        updatedAt: { gt: new Date(Date.now() - LIVE_DRAFT_SILENCE_MS) } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, mode: true, seq: true, files: true },
    })
    const draft = row ? LiveDraftSnapshotSchema.parse({
      draftId: row.id, mode: row.mode, seq: row.seq, files: row.files,
    }) : null
    return createApiResponse({ draft } satisfies LiveDraftResponse)
  })
}

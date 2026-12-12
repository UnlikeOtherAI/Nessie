import type { FastifyInstance } from 'fastify'
import type { KnowledgePageRecord } from '@nessie/knowledge'
import { SpaceDocumentTriggersRecordSchema } from '@nessie/schemas'
import { loadDocumentReviews } from '@nessie/team-admin'
import { z } from 'zod'

import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseRequest, sendApiError } from '../../../platform/http.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'

/**
 * What a document browser shows of document triggers
 * (docs/standards/document-triggers.md → "What a person sees"):
 *
 *   GET /api/v1/knowledge/spaces/:spaceId/document-triggers?pageIds=a,b,c
 *
 * Behind the space's own read rule and each page's own disclosure, never the
 * owner-only Triggers routes: the row badge *"Reviewed by CTO · v5"* for each
 * listed page a document trigger has reviewed, the review thread only for a
 * viewer who may open it, and whether "Tell an agent when this changes…" is
 * offered — the Triggers routes' own `requireOwner`, asked on the server.
 */

const MAX_PAGE_IDS = 100

const SpaceParamsSchema = z.object({ spaceId: NonEmptyStringSchema })
const QuerySchema = z.object({ pageIds: z.string().optional() })

const PageIdsSchema = z.array(z.string().uuid()).max(MAX_PAGE_IDS)

/** `a,b,c` as distinct ids, or null when one is not an id or there are too many. */
const pageIdsOf = (value: string | undefined): string[] | null => {
  const ids = value ? [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))] : []
  const parsed = PageIdsSchema.safeParse(ids)
  return parsed.success ? parsed.data : null
}

export const registerKnowledgeDocumentTriggerRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const { accessSpace, buildViewer, filterReadablePages, provider } = createKnowledgeAccess(deps)

  app.get('/spaces/:spaceId/document-triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const parsed = parseRequest({ params: SpaceParamsSchema, query: QuerySchema }, request, reply)
    if (!parsed) return reply
    const { params: { spaceId }, query } = parsed
    const pageIds = pageIdsOf(query.pageIds)
    if (!pageIds) {
      sendApiError(
        reply,
        400,
        'VALIDATION_ERROR',
        `pageIds is a comma-separated list of at most ${MAX_PAGE_IDS} page ids`,
        'pageIds',
      )
      return reply
    }
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'view')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const space = await accessSpace(actorContext, spaceId, viewer, 'read', reply)
    if (!space) return reply
    const organizationId = actorContext.tenant.organizationId
    const pages = (await Promise.all(pageIds.map((pageId) => provider.getPage(organizationId, pageId))))
      .filter((page): page is KnowledgePageRecord => page !== null && page.spaceId === space.id)
    const readable = await filterReadablePages(viewer, pages)
    const reviews = await loadDocumentReviews(prisma, {
      organizationId,
      pageIds: readable.map((page) => page.id),
      viewerUserId: actorContext.actor.actorId,
    })
    return createApiResponse(SpaceDocumentTriggersRecordSchema.parse({
      viewerCanCreateTriggers: actorContext.actor.roles?.includes('owner') === true,
      projectId: space.projectId,
      reviews,
    }))
  })
}

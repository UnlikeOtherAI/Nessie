import type { FastifyInstance } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import { SearchKnowledgePagesBodySchema } from '../contracts/knowledge-base.js'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getQueryEmbedding } from '../services/search-query-embedding.js'
import {
  attachPageEnvelope,
  createKnowledgeAccess,
  requireKnowledgePolicy,
  toKnowledgePaginationMeta,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { registerKnowledgePageCreationRoutes } from './knowledge-page-creations.js'
import { type SpreadsheetRouteContext } from './knowledge-spreadsheets-context.js'
import { registerKnowledgeSpacesRoutes } from './knowledge-spaces-routes.js'
import { registerKnowledgePagesRoutes } from './knowledge-pages-routes.js'
import { registerKnowledgeHistoryRoutes } from './knowledge-history-routes.js'

export const registerKnowledgeBaseRoutes = (
  app: FastifyInstance, deps: KnowledgeRouteDeps,
  spreadsheetContext?: SpreadsheetRouteContext,
): void => {
  const access = createKnowledgeAccess(deps)
  registerKnowledgePageCreationRoutes(app, deps, access)
  registerKnowledgeSpacesRoutes(app, deps, access)
  registerKnowledgePagesRoutes(app, deps, access)
  registerKnowledgeHistoryRoutes(app, deps, access, spreadsheetContext)
  const { requireActorContext } = deps
  const { provider, buildViewer, filterReadablePages, buildDisclosureViewer } = access

  app.post('/api/knowledge-base/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(SearchKnowledgePagesBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'search')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const organizationId = actorContext.tenant.organizationId
    // Explicit-only, for the same reason the space list is org-wide: the
    // viewer's own read rules already gate every hit (readableSpaceIdsSql), so
    // defaulting to the session's project only hid pages the caller may read.
    const projectId = body.projectId
    const query = body.query?.trim()
    // Hybrid needs query text and provider support; force keyword mode
    // otherwise. Both paths pass `viewer` through so the provider applies the
    // space-read SQL pre-filter itself (readableSpaceIdsSql) instead of the
    // per-space post-filter this route used to run after the fact — bypass
    // viewers were never filtered anyway.
    const hybridSearch = provider.searchPagesHybrid
    const mode = body.mode ?? (query ? 'hybrid' : 'keyword')

    if (mode === 'hybrid' && query && hybridSearch) {
      const queryEmbedding = await getQueryEmbedding(
        deps.sharedModelClient,
        query,
        attributionFromActorContext(actorContext),
      )
      const result = await hybridSearch({
        disclosureViewer: buildDisclosureViewer(viewer) ?? undefined,
        organizationId,
        query,
        queryEmbedding,
        embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
        viewer,
        projectId,
        spaceId: body.spaceId,
        limit: body.limit,
      })
      // `total` omitted: this is ranked semantic/lexical search (RRF-fused,
      // score-ordered), never a fixed cursor-paged set — a count answers a
      // different question than "how many hits" and the provider's hybrid
      // path (native-search-hybrid.ts) never supports a cursor at all.
      const readablePages = new Set((await filterReadablePages(
        viewer,
        result.data.map((hit) => hit.page),
      )).map((page) => page.id))
      return createApiResponse(
        result.data.filter((hit) => readablePages.has(hit.page.id)).map((hit) => ({
          page: attachPageEnvelope(hit.page, decision),
          snippet: hit.snippet,
          passages: hit.passages,
          score: hit.score,
        })),
        toKnowledgePaginationMeta(result.meta),
      )
    }

    const result = await provider.searchPages({
      ...body,
      organizationId,
      projectId,
      viewer,
      disclosureViewer: buildDisclosureViewer(viewer) ?? undefined,
    })
    // `total` omitted: this is the same free-text search endpoint's keyword
    // fallback (ranked search per the pagination contract) — its matching
    // predicate lives in the provider's raw SQL (native-search.ts), so a
    // separate count would either fork that WHERE clause or drift from it.
    const readablePages = new Set((await filterReadablePages(
      viewer,
      result.data.map((hit) => hit.page),
    )).map((page) => page.id))
    return createApiResponse(
      result.data.filter((hit) => readablePages.has(hit.page.id)).map((hit) => ({
        page: attachPageEnvelope(hit.page, decision),
        snippet: hit.snippet,
      })),
      toKnowledgePaginationMeta(result.meta),
    )
  })
}

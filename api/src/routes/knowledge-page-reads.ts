import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { KnowledgePageSummarySchema } from '@nessie/schemas';
import { buildNativeSourceRef, htmlToPlainText, wireframeRouteIndex } from '@nessie/knowledge';
import { attributionFromActorContext } from '@nessie/runtime';
import { KnowledgeListQuerySchema, SearchKnowledgePagesBodySchema } from '../contracts/knowledge-base.js';
import { createApiResponse, parseInput, parseOutput, sendApiError } from '../lib/api.js';
import { getQueryEmbedding } from '../services/search-query-embedding.js';
import { searchKnowledgePagesByKeyword } from '../services/knowledge-keyword-search.js'
import { attachPageEnvelope, createKnowledgeAccess, policyTrace, requireKnowledgePolicy, toKnowledgePaginationMeta, type KnowledgeRouteDeps } from './knowledge-base-access.js';
import { listSharedRootSubtree, readSharedRootPageId } from './knowledge-shares.js';

export const registerKnowledgePageReadRoutes = (
  app: FastifyInstance, deps: KnowledgeRouteDeps,
  access: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { prisma, requireActorContext } = deps
  const { provider, buildViewer, accessSpace, accessPageSpace, canReadVersion,
    filterReadablePages, buildDisclosureViewer, readablePage, projectPageParent } = access

  const listSpacePages = (summaries: boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(KnowledgeListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'view')
    if (!decision) return reply
    const { spaceId } = request.params as { spaceId: string }
    const viewer = await buildViewer(actorContext)
    // A folder somebody shared with this person lives in a space that is
    // private to the sharer. Naming the shared folder opens exactly its
    // subtree; without the parameter the ordinary 403 stands.
    const sharedRootPageId = readSharedRootPageId(request.query)
    if (sharedRootPageId !== null) {
      const shared = await listSharedRootSubtree(prisma, provider, {
        actorContext,
        viewer,
        spaceId,
        rootPageId: sharedRootPageId,
        summaries,
      })
      if (shared) {
        const readable = summaries ? shared.pages : await filterReadablePages(viewer, shared.pages)
        const visible = new Set(readable.map(page => page.id))
        return createApiResponse(
          readable.map(page => ({ ...page, parentPageId: page.parentPageId && visible.has(page.parentPageId)
            ? page.parentPageId : null })).map((page) => summaries
            ? parseOutput(KnowledgePageSummarySchema, attachPageEnvelope(page, decision))
            : attachPageEnvelope(page, decision)),
          // `PaginationMeta` has no `truncated`, and widening it would change
          // every response in the instance; a subtree cut at its row cap says
          // so with the field that already means "there is more than this".
          { hasMore: shared.truncated, nextCursor: null, prevCursor: null },
        )
      }
    }
    if (!(await accessSpace(actorContext, spaceId, viewer, 'read', reply))) return reply
    const input = {
      disclosureViewer: buildDisclosureViewer(viewer) ?? undefined,
      organizationId: actorContext.tenant.organizationId,
      spaceId,
      includeArchived: query.includeArchived === 'true',
    }
    const pages = summaries ? await provider.listPageSummaries(input) : await provider.listPages(input)
    const readablePages = summaries ? pages : await filterReadablePages(viewer, pages, true)
    return createApiResponse(readablePages.map((page) => summaries
      ? parseOutput(KnowledgePageSummarySchema, attachPageEnvelope(page, decision))
      : attachPageEnvelope(page, decision)))
  }
  app.get('/api/knowledge-base/spaces/:spaceId/pages', listSpacePages(false))
  app.get('/api/knowledge-base/spaces/:spaceId/page-summaries', listSpacePages(true))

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
      const readablePages = new Map((await filterReadablePages(
        viewer,
        result.data.map((hit) => hit.page),
        true,
      )).map((page) => [page.id, page]))
      return createApiResponse(
        result.data.flatMap((hit) => {
          const page = readablePages.get(hit.page.id)
          if (!page) return []
          return [{ page: attachPageEnvelope(page, decision),
            snippet: page.publishedReadOnly ? htmlToPlainText(page.publishedVersion?.body ?? '').slice(0, 280) : hit.snippet,
            passages: page.publishedReadOnly ? undefined : hit.passages,
            score: page.publishedReadOnly ? undefined : hit.score,
          }]
        }),
        toKnowledgePaginationMeta(result.meta),
      )
    }

    const result = await searchKnowledgePagesByKeyword(access, actorContext, viewer, body)
    // `total` omitted: this is the same free-text search endpoint's keyword
    // fallback (ranked search per the pagination contract) — its matching
    // predicate lives in the provider's raw SQL (native-search.ts), so a
    // separate count would either fork that WHERE clause or drift from it.
    return createApiResponse(
      result.data.map(({ page, snippet }) => ({ page: attachPageEnvelope(page, decision), snippet })),
      toKnowledgePaginationMeta(result.meta),
    )
  })

  const readPage = (view: 'page' | 'routes' | 'head') => async (request: FastifyRequest, reply: FastifyReply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId } = request.params as { pageId: string }
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    const space = await accessPageSpace(actorContext, page, viewer, 'read', reply, true)
    if (!space) return reply
    const projected = await readablePage(viewer, page)
    if (!projected) return sendApiError(reply, 403, 'POLICY_DENIED', 'Knowledge page content is not readable')
    if (view === 'head') {
      return reply.header('Cache-Control', 'private, no-store').send(createApiResponse({
        id: projected.id, kind: projected.kind, revision: projected.revision,
        publishedReadOnly: Boolean(projected.publishedReadOnly),
        latestVersion: projected.latestVersion ? { id: projected.latestVersion.id } : null,
      }))
    }
    const visible = await projectPageParent(projected, space, viewer)
    if (view === 'routes') {
      if (visible.kind !== 'package') return sendApiError(reply, 404, 'PACKAGE_NOT_FOUND', 'Package not found')
      return reply.header('Cache-Control', 'private, no-store').send(createApiResponse({
        spaceId: visible.spaceId,
        parentPageId: visible.parentPageId,
        routes: wireframeRouteIndex(visible.latestVersion?.body),
      }))
    }
    return createApiResponse(attachPageEnvelope(visible, decision))
  }
  app.get('/api/knowledge-base/pages/:pageId', readPage('page'))
  app.get('/api/knowledge-base/pages/:pageId/head', readPage('head'))
  app.get('/api/knowledge-base/pages/:pageId/package/routes', readPage('routes'))

  app.get('/api/knowledge-base/pages/:pageId/versions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId } = request.params as { pageId: string }
    const versionsPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!versionsPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, versionsPage, viewer, 'read', reply))) return reply
    const versions = await provider.listVersions(actorContext.tenant.organizationId, pageId)
    const decisions = await Promise.all(versions.map((version) => canReadVersion(viewer, version)))
    const readableVersions = versions.filter((_, index) => decisions[index])
    return createApiResponse(readableVersions.map((version) => ({
      ...version,
      policyChainTrace: policyTrace(decision),
      sourceRef: buildNativeSourceRef(pageId, version.id),
      visibilityReason: `version history visible, ${decision.reasonCode}`,
    })))
  })

}

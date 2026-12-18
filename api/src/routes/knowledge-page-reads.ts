import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { selectedTeamIdOf } from '@nessie/db';
import { buildNativeSourceRef, readPageHistory, PageHistoryError, wireframeRouteIndex } from '@nessie/knowledge';
import {
  DocumentActivityPageSchema,
  DocumentActivityQuerySchema,
  KnowledgePageSummarySchema,
} from '@nessie/schemas';
import { activityAgentPresenter, isUuid } from '@nessie/team-admin';
import { KnowledgeListQuerySchema, SearchKnowledgePagesBodySchema } from '../contracts/knowledge-base.js';
import { createApiResponse, parseInput, parseOutput, sendApiError } from '../lib/api.js';
import { organizationPersonNames } from '../services/organization-person-names.js';
import { guestReachArm } from '../lib/viewer-scope.js';
import { searchKnowledgePages } from '../services/knowledge-page-search.js';
import { attachPageEnvelope, createKnowledgeAccess, policyTrace, requireKnowledgePolicy, toKnowledgePaginationMeta, type KnowledgeRouteDeps } from './knowledge-base-access.js';
import {
  FileDraftRevisionQuery, hasFileDraftRevision, readableKnowledgePageVersion, readableKnowledgePageVersions,
} from './knowledge-base-file-access.js';
import { listSharedRootSubtree, readSharedRootPageId } from './knowledge-shares.js';

export const registerKnowledgePageReadRoutes = (
  app: FastifyInstance, deps: KnowledgeRouteDeps,
  access: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { prisma, requireActorContext } = deps
  const { provider, buildViewer, accessSpace, accessPageSpace,
    filterReadablePages, buildDisclosureViewer, readablePage, projectPageParent } = access

  const listSpacePages = (summaries: boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(KnowledgeListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'view')
    if (!decision) return reply
    const { spaceId } = routeParams(request.params, 'spaceId')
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
  app.get('/api/v1/knowledge/spaces/:spaceId/pages', { config: { guest: true } }, listSpacePages(false))
  app.get('/api/v1/knowledge/spaces/:spaceId/page-summaries', { config: { guest: true } }, listSpacePages(true))

  app.post('/api/v1/knowledge/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(SearchKnowledgePagesBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'search')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const result = await searchKnowledgePages(prisma, access, deps.sharedModelClient, actorContext, viewer, body)
    // `total` omitted: hybrid search is ranked (RRF-fused, score-ordered) and
    // never cursor-paged, and the keyword fallback's matching predicate lives
    // in the provider's raw SQL (native-search.ts), so a separate count would
    // either fork that WHERE clause or drift from it.
    return createApiResponse(
      result.data.map((hit) => ({ ...hit, page: attachPageEnvelope(hit.page, decision) })),
      toKnowledgePaginationMeta(result.meta),
    )
  })

  const readPage = (view: 'page' | 'routes' | 'head') => async (request: FastifyRequest, reply: FastifyReply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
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
  app.get('/api/v1/knowledge/pages/:pageId', { config: { guest: true } }, readPage('page'))
  app.get('/api/v1/knowledge/pages/:pageId/head', { config: { guest: true } }, readPage('head'))
  app.get('/api/v1/knowledge/pages/:pageId/package/routes', readPage('routes'))

  app.get('/api/v1/knowledge/pages/:pageId/versions', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const versionsPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!versionsPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, versionsPage, viewer, 'read', reply))) return reply
    const readableVersions = await readableKnowledgePageVersions(
      access, actorContext.tenant.organizationId, viewer, pageId)
    return createApiResponse(readableVersions.map((version) => ({
      ...version,
      policyChainTrace: policyTrace(decision),
      sourceRef: buildNativeSourceRef(pageId, version.id),
      visibilityReason: `version history visible, ${decision.reasonCode}`,
    })))
  })

  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const query = parseInput(FileDraftRevisionQuery,
      request.query, reply, 'query')
    if (!query) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const organizationId = actor.tenant.organizationId
    if (!isUuid(pageId) || !isUuid(versionId)) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Document version not found')
    }
    const page = await provider.getPage(organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actor)
    if (!(await accessPageSpace(actor, page, viewer, 'read', reply))) return reply
    const version = await readableKnowledgePageVersion(access, organizationId, viewer, pageId, versionId)
    if (!version) return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Document version not found')
    if (!hasFileDraftRevision(version, query.draftRevision)) {
      return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The document version changed.')
    }
    return reply.header('Cache-Control', 'private, no-store').send(createApiResponse(version))
  })

  // The document's history (docs/standards/history-reads.md): the versions
  // above with who saved them, and the change journal's renames, moves,
  // archive, restore and publish rows. It passes the version list's own gate,
  // and a page that has since been deleted answers as a missing one.
  app.get('/api/v1/knowledge/pages/:pageId/activity', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(DocumentActivityQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!isUuid(pageId)) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const organizationId = actorContext.tenant.organizationId
    const page = await provider.getPage(organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    try {
      const history = await readPageHistory(deps.prisma, {
        page,
        query,
        disclosureViewer: buildDisclosureViewer(viewer),
        presentAgents: activityAgentPresenter(deps.prisma, {
          organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          viewerUserId: actorContext.actor.actorId,
          personNames: organizationPersonNames(deps.prisma, {
            organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
            uoaIdentity: actorContext.actionContext.uoaIdentity, ...guestReachArm(actorContext),
          }, deps.personDisplays),
        }),
      })
      if (!history) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
      return reply.header('Cache-Control', 'private, no-store').send(createApiResponse(
        DocumentActivityPageSchema.parse(history)))
    } catch (error) {
      if (error instanceof PageHistoryError && error.code === 'CURSOR_INVALID') {
        return sendApiError(reply, 400, 'CURSOR_INVALID', 'Invalid activity cursor')
      }
      throw error
    }
  })

}

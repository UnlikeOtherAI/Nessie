import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { KnowledgePageRecord, KnowledgeSpaceRecord } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'

import {
  CreateKnowledgePageBodySchema,
  CreateKnowledgeSpaceBodySchema,
  KnowledgeListQuerySchema,
  SearchKnowledgePagesBodySchema,
  UpdateKnowledgeSpaceBodySchema,
} from '../contracts/knowledge-base.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import {
  createApiResponse,
  parseInput,
  parseRequest,
  sendApiError,
  sendCreated,
} from '../../../platform/http.js'
import { emitAuditEvent } from '../../../platform/audit.js'
import { getQueryEmbedding } from '../../../platform/search-embedding.js'
import {
  actorAuthorType,
  attachPageEnvelope,
  attachSpaceEnvelope,
  canManageKnowledgeSpaceAccess,
  canViewerReachProject,
  createKnowledgeAccess,
  requestIds,
  requireKnowledgePolicy,
  requireProjectId,
  toKnowledgePaginationMeta,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'
import { listSharedRootSubtree, readSharedRootPageId } from './knowledge-shares.js'

const SpaceParamsSchema = z.object({ spaceId: NonEmptyStringSchema })

export const registerKnowledgeSpaceRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  const { prisma, requireActorContext } = deps
  const {
    provider,
    buildViewer,
    accessSpace,
    accessSpaceForPageCreate,
    filterReadablePages,
    buildDisclosureViewer,
  } = createKnowledgeAccess(deps)

  app.get('/spaces', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(KnowledgeListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(
      deps,
      actorContext,
      reply,
      'knowledge_space',
      'view',
    )
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const result = await provider.listSpaces({
      organizationId: actorContext.tenant.organizationId,
      projectId: query.projectId,
      cursor: query.cursor,
      direction: query.direction,
      includePersonal: query.includePersonal === 'true',
      limit: query.limit,
      viewer,
    })
    return createApiResponse(
      result.data.map((space) => attachSpaceEnvelope(space, decision, viewer, actorContext)),
      toKnowledgePaginationMeta(result.meta),
    )
  })

  app.post('/spaces', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(CreateKnowledgeSpaceBodySchema, request.body, reply)
    if (!body) return reply
    const projectId = requireProjectId(actorContext, body.projectId, reply)
    if (!projectId) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'create')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const project = await prisma.project.findFirst({
      where: { id: projectId, organizationId: actorContext.tenant.organizationId, deletedAt: null },
      select: { id: true },
    })
    if (!project || !canViewerReachProject(viewer, projectId)) {
      sendApiError(
        reply,
        403,
        'POLICY_DENIED',
        'Cannot create a knowledge space in a project you do not belong to',
      )
      return reply
    }
    let space: KnowledgeSpaceRecord
    try {
      space = await provider.createSpace({
        ...body,
        organizationId: actorContext.tenant.organizationId,
        projectId,
        createdBy: actorContext.actor.actorId,
      })
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_SPACE_INVALID',
        message: 'Knowledge space could not be created',
        statusCode: 400,
      })
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.space.created',
      resourceType: 'knowledge_space',
      resourceId: space.id,
      outcome: 'success',
      metadata: { name: space.name },
      ...requestIds(request),
    })
    return sendCreated(reply, attachSpaceEnvelope(space, decision, viewer, actorContext))
  })

  app.get('/spaces/:spaceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'view')
    if (!decision) return reply
    const params = parseInput(SpaceParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { spaceId } = params
    const viewer = await buildViewer(actorContext)
    const space = await accessSpace(actorContext, spaceId, viewer, 'read', reply)
    if (!space) return reply
    return createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext))
  })

  app.patch('/spaces/:spaceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: UpdateKnowledgeSpaceBodySchema, params: SpaceParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { spaceId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'edit')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const changesAccess = body.writeRestricted !== undefined
      || body.memberUserIds !== undefined
      || body.memberAgentIds !== undefined
      || body.visibility !== undefined
      || body.sensitivityTier !== undefined
    const currentSpace = await accessSpace(
      actorContext,
      spaceId,
      viewer,
      changesAccess ? 'read' : 'write',
      reply,
    )
    if (!currentSpace) return reply
    if (changesAccess && !canManageKnowledgeSpaceAccess(currentSpace, actorContext, viewer)) {
      sendApiError(
        reply,
        403,
        'POLICY_DENIED',
        'Knowledge base access denied: SPACE_ADMIN_REQUIRED',
      )
      return reply
    }
    let space: KnowledgeSpaceRecord | null
    try {
      space = await provider.updateSpace(actorContext.tenant.organizationId, spaceId, body)
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_SPACE_INVALID',
        message: 'Knowledge space could not be updated',
        statusCode: 400,
      })
    }
    if (!space) return sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.space.updated',
      resourceType: 'knowledge_space',
      resourceId: space.id,
      outcome: 'success',
      ...requestIds(request),
    })
    return createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext))
  })

  app.delete('/spaces/:spaceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'edit')
    if (!decision) return reply
    const params = parseInput(SpaceParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { spaceId } = params
    const viewer = await buildViewer(actorContext)
    if (!(await accessSpace(actorContext, spaceId, viewer, 'write', reply))) return reply
    const requiredHome = await prisma.knowledgeSpace.findFirst({
      where: { id: spaceId, organizationId: actorContext.tenant.organizationId },
      select: { ownerAgentId: true },
    })
    if (requiredHome?.ownerAgentId) {
      return sendApiError(
        reply,
        409,
        'AGENT_DOCUMENT_HOME_REQUIRED',
        'An agent document home cannot be archived',
      )
    }
    const space = await provider.archiveSpace(actorContext.tenant.organizationId, spaceId)
    if (!space) return sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.space.archived',
      resourceType: 'knowledge_space',
      resourceId: space.id,
      outcome: 'success',
      ...requestIds(request),
    })
    return createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext))
  })

  app.get('/spaces/:spaceId/pages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { params: SpaceParamsSchema, query: KnowledgeListQuerySchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { params: { spaceId }, query } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'view')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const sharedRootPageId = readSharedRootPageId(request.query)
    if (sharedRootPageId !== null) {
      const shared = await listSharedRootSubtree(prisma, provider, {
        actorContext,
        viewer,
        spaceId,
        rootPageId: sharedRootPageId,
      })
      if (shared) {
        const readable = await filterReadablePages(viewer, shared.pages)
        return createApiResponse(
          readable.map((page) => attachPageEnvelope(page, decision)),
          { hasMore: shared.truncated, nextCursor: null, prevCursor: null },
        )
      }
    }
    if (!(await accessSpace(actorContext, spaceId, viewer, 'read', reply))) return reply
    const pages = await provider.listPages({
      disclosureViewer: buildDisclosureViewer(viewer) ?? undefined,
      organizationId: actorContext.tenant.organizationId,
      spaceId,
      includeArchived: query.includeArchived === 'true',
    })
    const readablePages = await filterReadablePages(viewer, pages)
    return createApiResponse(readablePages.map((page) => attachPageEnvelope(page, decision)))
  })

  app.post('/spaces/:spaceId/pages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: CreateKnowledgePageBodySchema, params: SpaceParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { spaceId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const space = await accessSpaceForPageCreate(
      actorContext,
      spaceId,
      viewer,
      body.parentPageId,
      reply,
    )
    if (!space) return reply
    if (body.projectId !== undefined && body.projectId !== space.projectId) {
      return sendApiError(
        reply,
        400,
        'KNOWLEDGE_PAGE_INVALID',
        'Knowledge pages inherit their project from the destination space',
      )
    }
    let page: KnowledgePageRecord
    try {
      page = await provider.createPage({
        ...body,
        organizationId: actorContext.tenant.organizationId,
        projectId: space.projectId,
        spaceId,
        authorId: actorContext.actor.actorId,
        authorType: actorAuthorType(actorContext),
        createdBy: actorContext.actor.actorId,
      })
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_INVALID',
        message: 'Knowledge page could not be created',
        statusCode: 400,
      })
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.created',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      metadata: { spaceId, title: page.title },
      ...requestIds(request),
    })
    return sendCreated(reply, attachPageEnvelope(page, decision))
  })

  app.post('/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(SearchKnowledgePagesBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'search')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const organizationId = actorContext.tenant.organizationId
    const projectId = body.projectId
    const query = body.query?.trim()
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

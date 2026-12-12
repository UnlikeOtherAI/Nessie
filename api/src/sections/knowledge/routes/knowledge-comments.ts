import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  createAnnotationService,
  findAnnotationLocation,
  isKnowledgeAnnotationError,
  type AnnotationAccess,
  type AnnotationActor,
  type SpaceViewer,
} from '@nessie/knowledge'
import type { AuditAction, AuthorizedActionContext } from '@nessie/schemas'
import {
  AnnotationListQuerySchema,
  CreateCommentBodySchema,
  CreateNoteBodySchema,
  CreateReplyBodySchema,
  EditAnnotationBodySchema,
  ToggleReactionBodySchema,
} from '../contracts/knowledge-comments.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseInput, parseRequest, sendApiError, sendCreated } from '../../../platform/http.js'
import { emitAuditEvent } from '../../../platform/audit.js'
import {
  actorAuthorType,
  createKnowledgeAccess,
  requireKnowledgePolicy,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'

const PageParamsSchema = z.object({ pageId: NonEmptyStringSchema })
const AnnotationParamsSchema = z.object({ annotationId: NonEmptyStringSchema })

const buildActor = (actorContext: AuthorizedActionContext): AnnotationActor => ({
  authorType: actorAuthorType(actorContext),
  authorId: actorContext.actor.actorId,
})

const sendAnnotationError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (isKnowledgeAnnotationError(error)) {
    if (error.code === 'not_found') {
      return sendApiError(reply, 404, 'ANNOTATION_NOT_FOUND', error.message)
    }
    if (error.code === 'forbidden') {
      return sendApiError(reply, 403, 'POLICY_DENIED', error.message)
    }
    return sendApiError(reply, 400, 'ANNOTATION_INVALID', error.message)
  }
  throw error
}

export const registerKnowledgeCommentRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  const { prisma, requireActorContext } = deps
  const { provider, buildViewer, accessPageSpace } = createKnowledgeAccess(deps)
  const service = createAnnotationService({ prisma })

  // Load a page and enforce space access, returning the AnnotationAccess the
  // service needs. Sends 404/403 and returns null when the caller may not proceed.
  const buildPageAccess = async (
    actorContext: AuthorizedActionContext,
    pageId: string,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
    reply: FastifyReply,
  ): Promise<AnnotationAccess | null> => {
    const organizationId = actorContext.tenant.organizationId
    const page = await provider.getPage(organizationId, pageId)
    if (!page) {
      sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
      return null
    }
    if (!(await accessPageSpace(actorContext, page, viewer, mode, reply))) return null
    const space = await provider.getSpace(organizationId, page.spaceId)
    if (!space) return null
    return { space, viewer, organizationId, pageId: page.id, spaceId: page.spaceId }
  }

  const accessForAnnotation = async (
    actorContext: AuthorizedActionContext,
    annotationId: string,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
    reply: FastifyReply,
  ): Promise<AnnotationAccess | null> => {
    const location = await findAnnotationLocation(
      prisma,
      actorContext.tenant.organizationId,
      annotationId,
    )
    if (!location) {
      sendApiError(reply, 404, 'ANNOTATION_NOT_FOUND', 'Annotation not found')
      return null
    }
    return buildPageAccess(actorContext, location.pageId, viewer, mode, reply)
  }

  const auditAnnotation = (
    actorContext: AuthorizedActionContext,
    request: FastifyRequest,
    action: AuditAction,
    annotation: { id: string; pageId: string; kind: string },
  ) =>
    emitAuditEvent(prisma, {
      actorContext,
      action,
      resourceType: 'knowledge_page',
      resourceId: annotation.pageId,
      outcome: 'success',
      metadata: { annotationId: annotation.id, kind: annotation.kind },
      ...requestIds(request),
    })

  app.get('/pages/:pageId/annotations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { params: PageParamsSchema, query: AnnotationListQuerySchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { params: { pageId }, query } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const access = await buildPageAccess(actorContext, pageId, viewer, 'read', reply)
    if (!access) return reply
    const items = await service.listForPage(access, query.kind ? { kind: query.kind } : undefined)
    return createApiResponse(items)
  })

  app.post('/pages/:pageId/comments', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: CreateCommentBodySchema, params: PageParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { pageId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const access = await buildPageAccess(actorContext, pageId, viewer, 'read', reply)
    if (!access) return reply
    try {
      const comment = await service.createComment(access, { body: body.body, actor: buildActor(actorContext) })
      await auditAnnotation(actorContext, request, 'kb.annotation.created', comment)
      return sendCreated(reply, comment)
    } catch (error) {
      return sendAnnotationError(reply, error)
    }
  })

  app.post('/pages/:pageId/notes', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: CreateNoteBodySchema, params: PageParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { pageId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const access = await buildPageAccess(actorContext, pageId, viewer, 'read', reply)
    if (!access) return reply
    try {
      const note = await service.createNote(access, {
        body: body.body,
        anchor: body.anchor,
        anchorVersionId: body.anchorVersionId ?? null,
        actor: buildActor(actorContext),
      })
      await auditAnnotation(actorContext, request, 'kb.annotation.created', note)
      return sendCreated(reply, note)
    } catch (error) {
      return sendAnnotationError(reply, error)
    }
  })

  app.post('/annotations/:annotationId/replies', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: CreateReplyBodySchema, params: AnnotationParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { annotationId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const access = await accessForAnnotation(actorContext, annotationId, viewer, 'read', reply)
    if (!access) return reply
    try {
      const replyRecord = await service.reply(access, {
        parentId: annotationId,
        body: body.body,
        actor: buildActor(actorContext),
      })
      await auditAnnotation(actorContext, request, 'kb.annotation.replied', replyRecord)
      return sendCreated(reply, replyRecord)
    } catch (error) {
      return sendAnnotationError(reply, error)
    }
  })

  app.post('/annotations/:annotationId/reactions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: ToggleReactionBodySchema, params: AnnotationParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { annotationId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const access = await accessForAnnotation(actorContext, annotationId, viewer, 'read', reply)
    if (!access) return reply
    try {
      const updated = await service.toggleReaction(access, {
        annotationId,
        emoji: body.emoji,
        actor: buildActor(actorContext),
      })
      return createApiResponse(updated)
    } catch (error) {
      return sendAnnotationError(reply, error)
    }
  })

  const setState = async (
    request: FastifyRequest,
    reply: FastifyReply,
    state: 'open' | 'resolved',
  ) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    // Resolve/reopen is a write to shared state: gated by the 'edit' capability
    // plus per-space write access (canWriteSpace) below.
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const params = parseInput(AnnotationParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { annotationId } = params
    const viewer = await buildViewer(actorContext)
    const access = await accessForAnnotation(actorContext, annotationId, viewer, 'write', reply)
    if (!access) return reply
    try {
      const updated = await service.setState(access, {
        annotationId,
        state,
        actor: buildActor(actorContext),
      })
      await auditAnnotation(
        actorContext,
        request,
        state === 'resolved' ? 'kb.annotation.resolved' : 'kb.annotation.reopened',
        updated,
      )
      return createApiResponse(updated)
    } catch (error) {
      return sendAnnotationError(reply, error)
    }
  }

  app.post('/annotations/:annotationId/resolve', (request, reply) =>
    setState(request, reply, 'resolved'),
  )
  app.post('/annotations/:annotationId/reopen', (request, reply) =>
    setState(request, reply, 'open'),
  )

  app.patch('/annotations/:annotationId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: EditAnnotationBodySchema, params: AnnotationParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { annotationId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    const access = await accessForAnnotation(actorContext, annotationId, viewer, 'read', reply)
    if (!access) return reply
    try {
      const updated = await service.edit(access, {
        annotationId,
        body: body.body,
        actor: buildActor(actorContext),
      })
      await auditAnnotation(actorContext, request, 'kb.annotation.updated', updated)
      return createApiResponse(updated)
    } catch (error) {
      return sendAnnotationError(reply, error)
    }
  })

  app.delete('/annotations/:annotationId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const params = parseInput(AnnotationParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { annotationId } = params
    const viewer = await buildViewer(actorContext)
    const access = await accessForAnnotation(actorContext, annotationId, viewer, 'read', reply)
    if (!access) return reply
    try {
      await service.remove(access, { annotationId, actor: buildActor(actorContext) })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.annotation.deleted',
        resourceType: 'knowledge_page',
        resourceId: access.pageId,
        outcome: 'success',
        metadata: { annotationId },
        ...requestIds(request),
      })
      return createApiResponse({ id: annotationId, deleted: true })
    } catch (error) {
      return sendAnnotationError(reply, error)
    }
  })
}

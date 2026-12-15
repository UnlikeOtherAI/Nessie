import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { attributionFromActorContext, recordStorageTransferUsage } from '@nessie/runtime'
import { toAttachmentRecord } from '../contracts/messaging.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { sendAttachmentDownload, sendFileServiceError } from './uploads.js'

/** Drawer files have their own lifecycle; saved version sources are immutable. */
export const registerKnowledgeBaseAttachmentRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { prisma, requireActorContext, fileService } = deps
  const { provider, buildViewer, accessPageSpace } = createKnowledgeAccess(deps)
  // ─── List a page's drawer attachments ─────────────────────────────────────
  app.get('/api/v1/knowledge/pages/:pageId/attachments', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    const attachments = await prisma.attachment.findMany({
      where: { knowledgePageId: pageId, organizationId: actorContext.tenant.organizationId },
      orderBy: { createdAt: 'asc' },
    })
    const sources = await prisma.knowledgePageVersion.findMany({
      where: { attachmentId: { in: attachments.map(attachment => attachment.id) } },
      select: { attachmentId: true },
    })
    const sourceIds = new Set(sources.map(source => source.attachmentId))
    return createApiResponse(attachments.filter(attachment => !sourceIds.has(attachment.id)).map(toAttachmentRecord))
  })

  // ─── Upload a drawer attachment to a page ─────────────────────────────────
  app.post('/api/v1/knowledge/pages/:pageId/attachments', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'write', reply))) return reply

    const file = await request.file()
    if (!file) return sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
    const mime = file.mimetype || 'application/octet-stream'
    const filename = file.filename || 'upload.bin'

    try {
      const { attachment, bytesWritten } = await fileService.store({
        attribution: attributionFromActorContext(actorContext),
        organizationId: actorContext.tenant.organizationId,
        uploaderId: actorContext.actor.actorId,
        filename,
        mime,
        body: file.file,
        knowledgePageId: pageId,
        scope: { projectId: page.projectId, teamId: page.teamId, spaceId: page.spaceId },
      })
      if (file.file.truncated) {
        await fileService.delete(
          attachment.id,
          actorContext.tenant.organizationId,
          attributionFromActorContext(actorContext),
          undefined,
          { onlyUnreferenced: true },
        )
        sendApiError(reply, 413, 'FILE_TOO_LARGE', 'File exceeds the upload limit')
        return reply
      }
      void recordStorageTransferUsage(prisma, {
        attribution: attributionFromActorContext(actorContext),
        bytes: bytesWritten,
        latencyMs: Date.now() - startedAt,
        metadata: { attachmentId: attachment.id, source: 'api.kb.attachment' },
        operation: 'upload',
      }).catch(() => undefined)
      return reply.code(201).send(createApiResponse(toAttachmentRecord(attachment)))
    } catch (error) {
      if (sendFileServiceError(reply, error)) return reply
      throw error
    }
  })

  // ─── Download a page attachment ───────────────────────────────────────────
  app.get('/api/v1/knowledge/attachments/:attachmentId/download', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { attachmentId } = routeParams(request.params, 'attachmentId')
    const row = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!row?.knowledgePageId || row.organizationId !== actorContext.tenant.organizationId) {
      return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    }
    const page = await provider.getPage(actorContext.tenant.organizationId, row.knowledgePageId)
    if (!page) return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    // Saved sources use their exact version download, which rechecks that
    // version's disclosure. The drawer cannot become a less restricted door.
    if (await prisma.knowledgePageVersion.count({ where: { attachmentId } }) > 0) {
      return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    }
    const download = await fileService.openDownload(
      attachmentId,
      actorContext.tenant.organizationId,
    )
    if (!download) {
      return sendApiError(reply, 404, 'ATTACHMENT_BYTES_MISSING', 'Attachment bytes not found')
    }
    return sendAttachmentDownload(request, reply, download, {
      attribution: attributionFromActorContext(actorContext),
      prisma,
      source: 'api.kb.attachment',
      startedAt,
    })
  })

  // ─── Delete a page attachment ─────────────────────────────────────────────
  app.delete('/api/v1/knowledge/attachments/:attachmentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { attachmentId } = routeParams(request.params, 'attachmentId')
    const row = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!row?.knowledgePageId || row.organizationId !== actorContext.tenant.organizationId) {
      return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    }
    const page = await provider.getPage(actorContext.tenant.organizationId, row.knowledgePageId)
    if (!page) return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'write', reply))) return reply
    try {
      await fileService.delete(
        attachmentId,
        actorContext.tenant.organizationId,
        attributionFromActorContext(actorContext),
        { projectId: page.projectId, teamId: page.teamId, spaceId: page.spaceId },
        { onlyUnreferenced: true },
      )
    } catch (error) {
      if (sendFileServiceError(reply, error)) return reply
      throw error
    }
    return reply.code(204).send()
  })

}

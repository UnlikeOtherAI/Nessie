import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { attributionFromActorContext, recordStorageTransferUsage } from '@nessie/runtime'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { toAttachmentRecord } from '../../../contracts/messaging.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import {
  createApiResponse,
  parseInput,
  sendApiError,
  sendCreated,
  sendNoContent,
} from '../../../platform/http.js'
import {
  createKnowledgeAccess,
  requireKnowledgePolicy,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { sendAttachmentDownload, sendFileServiceError } from './uploads.js'

const PageParamsSchema = z.object({ pageId: NonEmptyStringSchema })
const AttachmentParamsSchema = z.object({ attachmentId: NonEmptyStringSchema })

const StorageUsageQuerySchema = z.object({
  scopeType: z.enum(['organization', 'project', 'team', 'space', 'uploader']).default('organization'),
  scopeId: z.string().uuid().optional(),
})

const usageScopeId = (
  actorContext: AuthorizedActionContext,
  scopeType: string,
  scopeId: string | undefined,
): string | null => {
  if (scopeType === 'organization') return actorContext.tenant.organizationId
  return scopeId ?? null
}

const readUsage = async (
  fileService: FileService,
  organizationId: string,
  scopeType: string,
  scopeId: string,
): Promise<{ usedBytes: string; limitBytes: string | null }> => {
  if (scopeType === 'project') {
    const u = await fileService.currentUsage({ organizationId, projectId: scopeId })
    return { usedBytes: u.usedBytes.toString(), limitBytes: u.limitBytes?.toString() ?? null }
  }
  if (scopeType === 'team') {
    const u = await fileService.currentUsage({ organizationId, teamId: scopeId })
    return { usedBytes: u.usedBytes.toString(), limitBytes: u.limitBytes?.toString() ?? null }
  }
  if (scopeType === 'space') {
    const used = await fileService.usageForScope({ organizationId, spaceId: scopeId })
    return { usedBytes: used.toString(), limitBytes: null }
  }
  if (scopeType === 'uploader') {
    const used = await fileService.usageForScope({ organizationId, uploaderId: scopeId })
    return { usedBytes: used.toString(), limitBytes: null }
  }
  const u = await fileService.currentUsage({ organizationId })
  return { usedBytes: u.usedBytes.toString(), limitBytes: u.limitBytes?.toString() ?? null }
}

export const createKnowledgePageAttachmentDeleter = (deps: KnowledgeRouteDeps) => {
  const { prisma, fileService } = deps
  const { provider, buildViewer, accessPageSpace } = createKnowledgeAccess(deps)

  return async (
    _request: FastifyRequest,
    reply: FastifyReply,
    actorContext: AuthorizedActionContext,
    attachmentId: string,
  ): Promise<FastifyReply> => {
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const row = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!row?.knowledgePageId || row.organizationId !== actorContext.tenant.organizationId) {
      return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    }
    const page = await provider.getPage(actorContext.tenant.organizationId, row.knowledgePageId)
    if (!page) return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'write', reply))) return reply
    await fileService.delete(
      attachmentId,
      actorContext.tenant.organizationId,
      attributionFromActorContext(actorContext),
      { projectId: page.projectId, teamId: page.teamId, spaceId: page.spaceId },
    )
    return sendNoContent(reply)
  }
}

export const registerKnowledgePageAttachmentRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  const { prisma, requireActorContext, fileService } = deps
  const { provider, buildViewer, accessPageSpace } = createKnowledgeAccess(deps)

  const requireFilePart = async (request: FastifyRequest, reply: FastifyReply) => {
    const file = await request.file()
    if (!file) {
      sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
      return null
    }
    return file
  }

  // ─── List a page's drawer attachments ─────────────────────────────────────
  app.get('/pages/:pageId/attachments', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const params = parseInput(PageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { pageId } = params
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    const attachments = await prisma.attachment.findMany({
      where: { knowledgePageId: pageId, organizationId: actorContext.tenant.organizationId },
      orderBy: { createdAt: 'asc' },
    })
    return createApiResponse(attachments.map(toAttachmentRecord))
  })

  // ─── Upload a drawer attachment to a page ─────────────────────────────────
  app.post('/pages/:pageId/attachments', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const params = parseInput(PageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { pageId } = params
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'write', reply))) return reply

    const file = await requireFilePart(request, reply)
    if (!file) return reply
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
      return sendCreated(reply, toAttachmentRecord(attachment))
    } catch (error) {
      if (sendFileServiceError(reply, error)) return reply
      throw error
    }
  })

  // ─── Download a page attachment ───────────────────────────────────────────
  app.get('/attachments/:attachmentId/download', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const params = parseInput(AttachmentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { attachmentId } = params
    const row = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!row?.knowledgePageId || row.organizationId !== actorContext.tenant.organizationId) {
      return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    }
    const page = await provider.getPage(actorContext.tenant.organizationId, row.knowledgePageId)
    if (!page) return sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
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

  // ─── Storage usage (reporting) ────────────────────────────────────────────
  app.get('/storage-usage', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(StorageUsageQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'view')
    if (!decision) return reply
    const scopeType = query.scopeType ?? 'organization'
    const scopeId = usageScopeId(actorContext, scopeType, query.scopeId)
    if (!scopeId) {
      return sendApiError(reply, 400, 'SCOPE_ID_REQUIRED', 'scopeId is required for this scope')
    }
    const usage = await readUsage(fileService, actorContext.tenant.organizationId, scopeType, scopeId)
    return createApiResponse(usage)
  })
}

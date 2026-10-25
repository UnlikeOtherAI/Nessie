import { Readable } from 'node:stream'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { attributionFromActorContext, recordStorageTransferUsage } from '@nessie/runtime'
import type { FileService } from '@nessie/runtime'
import {
  coreDocumentFilename,
  isAgentCoreDocumentPage,
  isMarkdownAttachment,
  MARKDOWN_IMPORT_MAX_BYTES,
} from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { toAttachmentRecord } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readStreamCapped } from '../lib/markdown.js'
import { ZIP_LIST_MAX_BYTES, listZipEntries, readZipEntryText } from '../lib/zip.js'
import { emitAuditEvent } from '../services/audit.js'
import { KnowledgeFileRowError, storeFileWithRollback } from '../services/knowledge-file-store.js'
import {
  actorAuthorType,
  attachPageEnvelope,
  createKnowledgeAccess,
  requireAgentCoreDocumentEditAuthority,
  requireKnowledgePolicy,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'
import { enqueueKnowledgeExtract } from './knowledge-base-file-extract.js'
import { sendAttachmentDownload, sendFileServiceError } from './uploads.js'
import { canReadKnowledgeFileVersion } from './knowledge-base-file-access.js'
import { registerKnowledgeDocumentContentRoutes } from './knowledge-document-content.js'

const CreateFileNodeQuerySchema = z.object({
  parentPageId: z.string().uuid().optional(),
  title: z.string().min(1).max(512).optional(),
})

const ZipEntryQuerySchema = z.object({ path: z.string().min(1).max(4096) })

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

export const registerKnowledgeBaseFileRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  const { prisma, requireActorContext, fileService } = deps
  const { provider, buildViewer, accessSpace, accessPageSpace, canReadVersion } = createKnowledgeAccess(deps)
  registerKnowledgeDocumentContentRoutes(app, deps)

  const canReadRequestedVersion = async (
    organizationId: string,
    viewer: Awaited<ReturnType<typeof buildViewer>>,
    pageId: string,
    versionId: string,
  ): Promise<boolean> => {
    return canReadKnowledgeFileVersion({ provider, canReadVersion }, organizationId, viewer, pageId, versionId)
  }

  const requireFilePart = async (request: FastifyRequest, reply: FastifyReply) => {
    const file = await request.file()
    if (!file) {
      sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
      return null
    }
    return file
  }

  // ─── Create a file node in a space ────────────────────────────────────────
  app.post('/api/knowledge-base/spaces/:spaceId/files', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(CreateFileNodeQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { spaceId } = request.params as { spaceId: string }
    const viewer = await buildViewer(actorContext)
    const space = await accessSpace(actorContext, spaceId, viewer, 'write', reply)
    if (!space) return reply

    const file = await requireFilePart(request, reply)
    if (!file) return reply
    const mime = file.mimetype || 'application/octet-stream'
    const filename = file.filename || 'upload.bin'

    // Markdown is a file document: bytes are its authority and the provider
    // reads those stored bytes back through FileService to derive the rendered
    // body/chunks in the same version write.
    if (isMarkdownAttachment({ filename, mime })) {
      const buffer = await readStreamCapped(file.file, MARKDOWN_IMPORT_MAX_BYTES)
      if (!buffer) {
        sendApiError(reply, 413, 'FILE_TOO_LARGE', 'Markdown document exceeds the import limit')
        return reply
      }
      const body = Readable.from([buffer]) as Readable & { truncated: boolean }
      body.truncated = false
      try {
        const outcome = await storeFileWithRollback(
          fileService,
          {
            attribution: attributionFromActorContext(actorContext),
            body,
            filename,
            mime,
            organizationId: actorContext.tenant.organizationId,
            scope: { projectId: space.projectId, teamId: space.teamId, spaceId: space.id },
            uploaderId: actorContext.actor.actorId,
          },
          (attachmentId) => provider.createPage({
            attachmentId,
            authorId: actorContext.actor.actorId,
            authorType: actorAuthorType(actorContext),
            createdBy: actorContext.actor.actorId,
            kind: 'file',
            organizationId: actorContext.tenant.organizationId,
            parentPageId: query.parentPageId ?? null,
            projectId: space.projectId,
            spaceId,
            title: query.title ?? filename,
          }),
        )
        if (outcome.kind === 'truncated') {
          sendApiError(reply, 413, 'FILE_TOO_LARGE', 'Markdown document exceeds the import limit')
          return reply
        }
        const page = outcome.row
        await emitAuditEvent(prisma, {
          actorContext,
          action: 'kb.page.created',
          resourceType: 'knowledge_page',
          resourceId: page.id,
          outcome: 'success',
          metadata: { spaceId, title: page.title, kind: 'file', importedFrom: 'markdown' },
          ...requestIds(request),
        })
        return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
      } catch (error) {
        if (error instanceof KnowledgeFileRowError) {
          return sendKnowledgeMutationError(request, reply, error.cause, {
            code: 'KNOWLEDGE_PAGE_INVALID',
            message: 'Markdown document could not be created',
            statusCode: 400,
          })
        }
        if (sendFileServiceError(reply, error)) return reply
        return sendKnowledgeMutationError(request, reply, error, {
          code: 'KNOWLEDGE_PAGE_INVALID',
          message: 'Markdown document could not be created',
          statusCode: 400,
        })
      }
    }

    let outcome
    try {
      outcome = await storeFileWithRollback(
        fileService,
        {
          attribution: attributionFromActorContext(actorContext),
          organizationId: actorContext.tenant.organizationId,
          uploaderId: actorContext.actor.actorId,
          filename,
          mime,
          body: file.file,
          scope: { projectId: space.projectId, teamId: space.teamId, spaceId: space.id },
        },
        (attachmentId) =>
          provider.createPage({
            organizationId: actorContext.tenant.organizationId,
            projectId: space.projectId,
            spaceId,
            kind: 'file',
            title: query.title ?? filename,
            parentPageId: query.parentPageId ?? null,
            attachmentId,
            authorId: actorContext.actor.actorId,
            authorType: actorAuthorType(actorContext),
            createdBy: actorContext.actor.actorId,
          }),
      )
    } catch (error) {
      if (error instanceof KnowledgeFileRowError) {
        return sendKnowledgeMutationError(request, reply, error.cause, {
          code: 'KNOWLEDGE_PAGE_INVALID',
          message: 'File node could not be created',
          statusCode: 400,
        })
      }
      if (sendFileServiceError(reply, error)) return reply
      throw error
    }

    if (outcome.kind === 'truncated') {
      sendApiError(reply, 413, 'FILE_TOO_LARGE', 'File exceeds the upload limit')
      return reply
    }
    const { attachmentId, row: page } = outcome
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.created',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      metadata: { spaceId, title: page.title, kind: 'file' },
      ...requestIds(request),
    })
    if (page.latestVersion) {
      await enqueueKnowledgeExtract(prisma, {
        organizationId: actorContext.tenant.organizationId,
        pageId: page.id,
        versionId: page.latestVersion.id,
        attachmentId,
        filename,
        mime,
      })
    }
    return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
  })

  // ─── Upload a new version of a file node ──────────────────────────────────
  app.post('/api/knowledge-base/pages/:pageId/file-version', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId } = request.params as { pageId: string }
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    if (page.kind !== 'file') {
      return sendApiError(reply, 400, 'NOT_A_FILE_NODE', 'Page is not a file node')
    }
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'write', reply))) return reply
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply

    const file = await requireFilePart(request, reply)
    if (!file) return reply
    const fieldValue = (name: string) => {
      const field = file.fields[name]
      return !Array.isArray(field) && field && 'value' in field ? field.value : undefined
    }
    const expectedLatestVersionId = z.string().uuid().optional().safeParse(fieldValue('baseVersionId'))
    if (!expectedLatestVersionId.success) {
      return sendApiError(reply, 400, 'INVALID_BASE_VERSION', 'baseVersionId must be a UUID')
    }
    // The Markdown editor autosaves: `false` collapses into the person's open
    // version inside ten quiet minutes, `true` (leaving the editor) seals it.
    // Absent, an upload is its own version (version-collapse.ts).
    const version = z.enum(['true', 'false']).optional().safeParse(fieldValue('version'))
    if (!version.success) return sendApiError(reply, 400, 'INVALID_VERSION_INTENT', 'version must be true or false')
    const versionIntent = version.data === undefined ? undefined : version.data === 'true' ? 'version' : 'autosave'
    const mime = file.mimetype || 'application/octet-stream'
    const filename = file.filename || 'upload.bin'
    const markdownUpload = isMarkdownAttachment({ filename, mime })
    const core = await isAgentCoreDocumentPage(prisma, pageId)
    if (core && (!markdownUpload || filename !== coreDocumentFilename(core.role))) {
      return sendApiError(
        reply,
        409,
        'AGENT_CORE_FILE_REQUIRED',
        `Required agent instructions must remain the Markdown file ${coreDocumentFilename(core.role)}`,
      )
    }
    const markdownBuffer = markdownUpload
      ? await readStreamCapped(file.file, MARKDOWN_IMPORT_MAX_BYTES)
      : null
    if (markdownUpload && !markdownBuffer) {
      sendApiError(reply, 413, 'FILE_TOO_LARGE', 'Markdown document exceeds the import limit')
      return reply
    }
    const body = markdownBuffer
      ? Object.assign(Readable.from([markdownBuffer]), { truncated: false })
      : file.file

    // `addFileVersion` returning null (the page vanished between the read
    // above and now) is not a validation fault; it is wrapped so it reaches
    // the 404 branch below instead of `sendKnowledgeMutationError`'s generic one.
    class FileVersionPageNotFound extends Error {}

    let outcome
    try {
      outcome = await storeFileWithRollback(
        fileService,
        {
          attribution: attributionFromActorContext(actorContext),
          organizationId: actorContext.tenant.organizationId,
          uploaderId: actorContext.actor.actorId,
          filename,
          mime,
          body,
          scope: { projectId: page.projectId, teamId: page.teamId, spaceId: page.spaceId },
        },
        async (attachmentId) => {
          const version = await provider.addFileVersion({
            organizationId: actorContext.tenant.organizationId,
            pageId,
            attachmentId,
            authorId: actorContext.actor.actorId,
            authorType: actorAuthorType(actorContext),
            expectedLatestVersionId: expectedLatestVersionId.data,
            ...(versionIntent ? { versionIntent } : {}),
          })
          if (!version) throw new FileVersionPageNotFound()
          return version
        },
      )
    } catch (error) {
      if (error instanceof KnowledgeFileRowError) {
        if (error.cause instanceof FileVersionPageNotFound) {
          return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
        }
        if (
          error.cause instanceof Error
          && error.cause.message === 'The file changed after this Markdown editor opened'
        ) {
          return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', error.cause.message)
        }
        return sendKnowledgeMutationError(request, reply, error.cause, {
          code: 'KNOWLEDGE_PAGE_INVALID',
          message: 'File version could not be added',
          statusCode: 400,
        })
      }
      if (sendFileServiceError(reply, error)) return reply
      throw error
    }

    if (outcome.kind === 'truncated') {
      sendApiError(reply, 413, 'FILE_TOO_LARGE', 'File exceeds the upload limit')
      return reply
    }
    const { attachmentId, row: { releasedAttachmentId, ...written } } = outcome
    // Committed: bytes no version names any more — the replaced open version's,
    // or this upload's own when it matched the page — leave through FileService.
    if (releasedAttachmentId) {
      await fileService.delete(releasedAttachmentId, actorContext.tenant.organizationId,
        attributionFromActorContext(actorContext))
        .catch((error: unknown) => request.log.warn({ err: error, releasedAttachmentId }, 'released file bytes stayed'))
    }
    if (!markdownUpload && written.attachmentId === attachmentId) {
      await enqueueKnowledgeExtract(prisma, {
        organizationId: actorContext.tenant.organizationId,
        pageId,
        versionId: written.id,
        attachmentId,
        filename,
        mime,
      })
    }
    return reply.code(201).send(createApiResponse(written))
  })

  // ─── Download a specific version's file ───────────────────────────────────
  app.get('/api/knowledge-base/pages/:pageId/versions/:versionId/download', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId, versionId } = request.params as { pageId: string; versionId: string }
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    if (!(await canReadRequestedVersion(actorContext.tenant.organizationId, viewer, pageId, versionId))) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }

    const version = await prisma.knowledgePageVersion.findFirst({
      where: { id: versionId, pageId },
      select: { attachmentId: true },
    })
    if (!version?.attachmentId) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }
    const download = await fileService.openDownload(
      version.attachmentId,
      actorContext.tenant.organizationId,
    )
    if (!download) {
      return sendApiError(reply, 404, 'ATTACHMENT_BYTES_MISSING', 'File bytes not found')
    }
    return sendAttachmentDownload(request, reply, download, {
      attribution: attributionFromActorContext(actorContext),
      prisma,
      source: 'api.kb.fileVersion',
      startedAt,
    })
  })

  // ─── List the contents of a zip file node (no extraction to disk) ─────────
  app.get('/api/knowledge-base/pages/:pageId/versions/:versionId/zip', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId, versionId } = request.params as { pageId: string; versionId: string }
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    if (!(await canReadRequestedVersion(actorContext.tenant.organizationId, viewer, pageId, versionId))) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }

    const version = await prisma.knowledgePageVersion.findFirst({
      where: { id: versionId, pageId },
      select: { attachmentId: true },
    })
    if (!version?.attachmentId) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }
    const opened = await fileService.openStream(version.attachmentId, actorContext.tenant.organizationId)
    if (!opened) return sendApiError(reply, 404, 'ATTACHMENT_BYTES_MISSING', 'File bytes not found')
    const buffer = await readStreamCapped(opened.stream, ZIP_LIST_MAX_BYTES)
    if (!buffer) return createApiResponse({ entries: [], tooLarge: true })
    try {
      return createApiResponse({ entries: listZipEntries(buffer), tooLarge: false })
    } catch {
      return sendApiError(reply, 400, 'NOT_A_ZIP', 'File is not a readable zip archive')
    }
  })

  // ─── Peek a single text entry inside a zip ────────────────────────────────
  app.get('/api/knowledge-base/pages/:pageId/versions/:versionId/zip/entry', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const query = parseInput(ZipEntryQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId, versionId } = request.params as { pageId: string; versionId: string }
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    if (!(await canReadRequestedVersion(actorContext.tenant.organizationId, viewer, pageId, versionId))) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }

    const version = await prisma.knowledgePageVersion.findFirst({
      where: { id: versionId, pageId },
      select: { attachmentId: true },
    })
    if (!version?.attachmentId) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }
    const opened = await fileService.openStream(version.attachmentId, actorContext.tenant.organizationId)
    if (!opened) return sendApiError(reply, 404, 'ATTACHMENT_BYTES_MISSING', 'File bytes not found')
    const buffer = await readStreamCapped(opened.stream, ZIP_LIST_MAX_BYTES)
    if (!buffer) return sendApiError(reply, 413, 'FILE_TOO_LARGE', 'Zip is too large to read inline')
    let result: Awaited<ReturnType<typeof readZipEntryText>>
    try {
      result = await readZipEntryText(buffer, query.path)
    } catch {
      return sendApiError(reply, 400, 'NOT_A_ZIP', 'File is not a readable zip archive')
    }
    if (!result) return sendApiError(reply, 404, 'ZIP_ENTRY_NOT_FOUND', 'Entry not found in archive')
    return createApiResponse(result)
  })

  // ─── List a page's drawer attachments ─────────────────────────────────────
  app.get('/api/knowledge-base/pages/:pageId/attachments', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId } = request.params as { pageId: string }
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
  app.post('/api/knowledge-base/pages/:pageId/attachments', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId } = request.params as { pageId: string }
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
      return reply.code(201).send(createApiResponse(toAttachmentRecord(attachment)))
    } catch (error) {
      if (sendFileServiceError(reply, error)) return reply
      throw error
    }
  })

  // ─── Download a page attachment ───────────────────────────────────────────
  app.get('/api/knowledge-base/attachments/:attachmentId/download', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { attachmentId } = request.params as { attachmentId: string }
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

  // ─── Delete a page attachment ─────────────────────────────────────────────
  app.delete('/api/knowledge-base/attachments/:attachmentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { attachmentId } = request.params as { attachmentId: string }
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
    return reply.code(204).send()
  })

  // ─── Storage usage (reporting) ────────────────────────────────────────────
  app.get('/api/knowledge-base/storage-usage', async (request, reply) => {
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

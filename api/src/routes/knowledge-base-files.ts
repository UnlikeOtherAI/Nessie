import { Readable } from 'node:stream'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  coreDocumentFilename,
  isAgentCoreDocumentPage,
  isMarkdownAttachment,
  MARKDOWN_IMPORT_MAX_BYTES,
} from '@nessie/knowledge'
import { z } from 'zod'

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
import { registerKnowledgeBaseAttachmentRoutes } from './knowledge-base-attachments.js'
import { registerKnowledgeStorageUsageRoutes } from './knowledge-storage-usage.js'
import { canReadKnowledgeFileVersion } from './knowledge-base-file-access.js'
import { registerKnowledgeDocumentContentRoutes } from './knowledge-document-content.js'

const CreateFileNodeQuerySchema = z.object({
  parentPageId: z.string().uuid().optional(),
  title: z.string().min(1).max(512).optional(),
})

const ZipEntryQuerySchema = z.object({ path: z.string().min(1).max(4096) })

export const registerKnowledgeBaseFileRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  registerKnowledgeBaseAttachmentRoutes(app, deps)
  registerKnowledgeStorageUsageRoutes(app, deps)
  registerKnowledgeDocumentContentRoutes(app, deps)
  const { prisma, requireActorContext, fileService } = deps
  const { provider, buildViewer, accessSpace, accessPageSpace, canReadVersion } = createKnowledgeAccess(deps)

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
      const buffer = await readStreamCapped(file.file, MARKDOWN_IMPORT_MAX_BYTES, { drain: true })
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
      ? await readStreamCapped(file.file, MARKDOWN_IMPORT_MAX_BYTES, { drain: true })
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
        attributionFromActorContext(actorContext), undefined, { onlyUnreferenced: true })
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


}

import { routeParams } from '../lib/request-input.js'
import { Readable } from 'node:stream'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  coreDocumentFilename,
  isAgentCoreDocumentPage,
  isMarkdownAttachment,
  MARKDOWN_IMPORT_MAX_BYTES,
  KnowledgeFileVersionConflictError,
  KnowledgeInferenceOriginError,
} from '@nessie/knowledge'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readStreamCapped } from '../lib/markdown.js'
import { ZIP_LIST_MAX_BYTES, listZipEntries, readZipEntryText } from '../lib/zip.js'
import { KnowledgeFileRowError } from '../services/knowledge-file-store.js'
import { createKnowledgeFilePage } from '../services/knowledge-file-create.js'
import { FileVersionPageNotFound, writeKnowledgeFileVersion } from '../services/knowledge-file-version.js'
import {
  attachPageEnvelope,
  createKnowledgeAccess,
  requireAgentCoreDocumentEditAuthority,
  requireKnowledgePolicy,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'
import { resolveKnowledgeSpaceWrite } from '../services/knowledge-space-write.js'
import { sendAttachmentDownload, sendFileServiceError } from './uploads.js'
import { registerKnowledgeBaseAttachmentRoutes } from './knowledge-base-attachments.js'
import { registerKnowledgeStorageUsageRoutes } from './knowledge-storage-usage.js'
import { FileDraftRevisionQuery, hasFileDraftRevision, readableKnowledgePageVersion } from './knowledge-base-file-access.js'
import { registerKnowledgeDocumentContentRoutes } from './knowledge-document-content.js'

const CreateFileNodeQuerySchema = z.object({
  parentPageId: z.string().uuid().optional(),
  title: z.string().min(1).max(512).optional(),
})

const ZipEntryQuerySchema = FileDraftRevisionQuery.extend({ path: z.string().min(1).max(4096) })

export const registerKnowledgeBaseFileRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  registerKnowledgeBaseAttachmentRoutes(app, deps)
  registerKnowledgeStorageUsageRoutes(app, deps)
  registerKnowledgeDocumentContentRoutes(app, deps)
  const { prisma, requireActorContext, fileService } = deps
  const { provider, buildViewer, buildDisclosureViewer, denyAccess, accessPageSpace } = createKnowledgeAccess(deps)

  const readRequestedVersion = async (
    organizationId: string,
    viewer: Awaited<ReturnType<typeof buildViewer>>,
    pageId: string,
    versionId: string,
  ) => readableKnowledgePageVersion({ provider, buildDisclosureViewer }, organizationId, viewer, pageId, versionId)

  const requireFilePart = async (request: FastifyRequest, reply: FastifyReply) => {
    const file = await request.file()
    if (!file) {
      sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
      return null
    }
    return file
  }

  // ─── Create a file node in a space ────────────────────────────────────────
  app.post('/api/v1/knowledge/spaces/:spaceId/files', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(CreateFileNodeQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { spaceId } = routeParams(request.params, 'spaceId')
    const viewer = await buildViewer(actorContext)
    const destination = await resolveKnowledgeSpaceWrite(provider, actorContext.tenant.organizationId, spaceId, viewer)
    if (destination.kind === 'missing') return sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
    if (destination.kind === 'denied') return denyAccess(reply, 'WRITE_NOT_PERMITTED')

    const file = await requireFilePart(request, reply)
    if (!file) return reply
    const mime = file.mimetype || 'application/octet-stream'
    const filename = file.filename || 'upload.bin'

    const markdown = isMarkdownAttachment({ filename, mime })
    try {
      const outcome = await createKnowledgeFilePage({ prisma, provider, fileService }, {
        actor: actorContext, space: destination.space, ...query, filename, mime, body: file.file,
        auditRequest: requestIds(request),
      })
      if (outcome.kind === 'truncated') {
        return sendApiError(reply, 413, 'FILE_TOO_LARGE', outcome.markdown
          ? 'Markdown document exceeds the import limit' : 'File exceeds the upload limit')
      }
      return reply.code(201).send(createApiResponse(attachPageEnvelope(outcome.row, decision)))
    } catch (error) {
      if (!(error instanceof KnowledgeFileRowError) && sendFileServiceError(reply, error)) return reply
      if (error instanceof KnowledgeFileRowError || error instanceof KnowledgeInferenceOriginError || markdown) {
        const cause = error instanceof KnowledgeFileRowError ? error.cause : error
        return sendKnowledgeMutationError(request, reply, cause, {
          code: 'KNOWLEDGE_PAGE_INVALID',
          message: markdown ? 'Markdown document could not be created' : 'File node could not be created',
          statusCode: 400,
        })
      }
      throw error
    }
  })

  // ─── Upload a new version of a file node ──────────────────────────────────
  app.post('/api/v1/knowledge/pages/:pageId/file-version', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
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
    const expectedDraftRevision = z.string().regex(/^\d+$/).transform(Number)
      .pipe(z.number().int().nonnegative()).optional().safeParse(fieldValue('baseDraftRevision'))
    if (!expectedDraftRevision.success || (expectedDraftRevision.data !== undefined && !expectedLatestVersionId.data)) {
      return sendApiError(reply, 400, 'INVALID_BASE_VERSION', 'baseDraftRevision requires a baseVersionId')
    }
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

    let outcome
    try {
      outcome = await writeKnowledgeFileVersion({
        actor: actorContext, body, fileService, filename, markdown: markdownUpload, mime,
        page, prisma, provider, expectedLatestVersionId: expectedLatestVersionId.data,
        expectedDraftRevision: expectedDraftRevision.data,
        onCleanupError: (error, attachmentId) => request.log.warn(
          { err: error, releasedAttachmentId: attachmentId }, 'released file bytes stayed'),
        ...(versionIntent ? { versionIntent } : {}),
      })
    } catch (error) {
      if (error instanceof KnowledgeFileRowError) {
        if (error.cause instanceof FileVersionPageNotFound) {
          return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
        }
        if (
          error.cause instanceof KnowledgeFileVersionConflictError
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
    return reply.code(201).send(createApiResponse(outcome.row))
  })

  // ─── Download a specific version's file ───────────────────────────────────
  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/download', async (request, reply) => {
    const startedAt = Date.now()
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    const version = await readRequestedVersion(actorContext.tenant.organizationId, viewer, pageId, versionId)
    if (!version?.attachmentId) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }
    const query = parseInput(FileDraftRevisionQuery, request.query, reply, 'query')
    if (!query) return reply
    if (!hasFileDraftRevision(version, query.draftRevision)) {
      return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The source draft changed before it could be read.')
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
  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/zip', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(FileDraftRevisionQuery, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    const version = await readRequestedVersion(actorContext.tenant.organizationId, viewer, pageId, versionId)
    if (!version?.attachmentId) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }
    if (!hasFileDraftRevision(version, query.draftRevision)) {
      return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The archive version changed.')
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
  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/zip/entry', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const query = parseInput(ZipEntryQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    const version = await readRequestedVersion(actorContext.tenant.organizationId, viewer, pageId, versionId)
    if (!version?.attachmentId) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }
    if (!hasFileDraftRevision(version, query.draftRevision)) {
      return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The archive version changed.')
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

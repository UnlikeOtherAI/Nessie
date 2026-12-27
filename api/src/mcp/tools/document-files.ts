import { Readable } from 'node:stream'
import { coreDocumentFilename, isKnowledgeConflictError, isMarkdownAttachment,
  KnowledgeFileVersionConflictError, KnowledgeInferenceOriginError, MARKDOWN_IMPORT_MAX_BYTES } from '@nessie/knowledge'
import { collectStream } from '@nessie/runtime'
import { z } from 'zod'
import { emitAuditEvent } from '../../services/audit.js'
import { PACKAGE_ZIP_MAX_BYTES } from '../../services/document-package-archive.js'
import { extractKnowledgeArchive } from '../../services/knowledge-archive-extract.js'
import { createKnowledgeFilePage } from '../../services/knowledge-file-create.js'
import { KnowledgeFileRowError } from '../../services/knowledge-file-store.js'
import { writeKnowledgeFileVersion } from '../../services/knowledge-file-version.js'
import { createKnowledgePackageFromArchive, KnowledgePackageImportError } from '../../services/knowledge-package-create.js'
import { resolveKnowledgeSpaceWrite } from '../../services/knowledge-space-write.js'
import { clientsCall } from '../clients-runtime.js'
import { binaryFields, stageBinary } from '../mail-upload.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { openMcpDocument, openMcpEditableDocument } from './document-access.js'
import { locateHtmlLiteral } from './document-html-literal.js'
import { MCP_ATTACHMENT_MAX_BYTES } from '../upload-limit.js'

const draftRevision = z.number().int().nonnegative()
const literal = z.string().max(12000).refine(value => Buffer.byteLength(value) <= 12000
  && Buffer.from(value).toString('utf8') === value, 'Supply at most 12000 bytes of UTF-8 text.')
const base64 = z.string().max(Math.ceil(MCP_ATTACHMENT_MAX_BYTES / 3) * 4)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/).refine(value => value.length % 4 === 0)

export const createDocumentUpload = async (
  context: Pick<McpToolContext, 'actorContext' | 'prisma' | 'knowledge' | 'fileService' | 'checkPolicy'
    | 'auditRequest' | 'beginUpload'>, input: Record<string, unknown>, uploaded?: Buffer,
) => {
  const { actorContext: actor, prisma, knowledge, fileService } = context
  if (!knowledge || !fileService) return { code: 'STORAGE_UNAVAILABLE', error: 'Document storage is unavailable.' }
  const decision = await context.checkPolicy(prisma, actor, 'knowledge_page', 'create')
  if (!decision.allowed) {
    return { code: 'POLICY_DENIED', error: `Knowledge base access denied: ${decision.reasonCode}` }
  }
  const { provider } = knowledge
  const viewer = await knowledge.buildViewer(actor)
  const destination = await resolveKnowledgeSpaceWrite(provider, actor.tenant.organizationId,
    input.spaceId as string, viewer)
  if (destination.kind === 'missing') return { code: 'KNOWLEDGE_SPACE_NOT_FOUND', error: 'Space not found.' }
  if (destination.kind === 'denied') {
    return { code: 'WRITE_NOT_PERMITTED', error: 'You cannot write to this space.' }
  }
  const filename = input.filename as string
  const parentPageId = input.parentPageId as string | undefined
  const archiveMode = input.archiveMode ?? 'keep'
  if (archiveMode === 'extract' && !/\.zip$/iu.test(filename)) {
    return { code: 'VALIDATION_ERROR', error: 'Extract mode requires a .zip filename.' }
  }
  if (archiveMode === 'wireframe' && !/\.wf\.zip$/iu.test(filename)) {
    return { code: 'VALIDATION_ERROR', error: 'Wireframe mode requires a .wf.zip filename.' }
  }
  if (!uploaded && input.sizeBytes !== undefined) {
    if (archiveMode === 'wireframe' && Number(input.sizeBytes) > PACKAGE_ZIP_MAX_BYTES) {
      return { code: 'FILE_TOO_LARGE', error: 'Wireframe packages are limited to 8 MiB.' }
    }
    return stageBinary(context, input, { kind: 'documents', spaceId: input.spaceId as string,
      ...(parentPageId ? { parentPageId } : {}), archiveMode: archiveMode as 'keep' | 'extract' | 'wireframe' })
  }
  const content = input.contentBase64
  const bytes = uploaded ?? (typeof content === 'string' ? Buffer.from(content, 'base64') : null)
  if (!bytes || (!uploaded && (bytes.toString('base64') !== content || input.sha256 !== undefined))) {
    return { code: 'VALIDATION_ERROR', error: 'Supply sizeBytes for PUT or canonical contentBase64.' }
  }
  if (bytes.length > MCP_ATTACHMENT_MAX_BYTES) {
    return { code: 'FILE_TOO_LARGE', error: 'Files sent through MCP are limited to 10 MiB.' }
  }
  if (archiveMode === 'wireframe' && bytes.length > PACKAGE_ZIP_MAX_BYTES) {
    return { code: 'FILE_TOO_LARGE', error: 'Wireframe packages are limited to 8 MiB.' }
  }
  const space = destination.space
  return clientsCall(async () => {
    try {
      if (archiveMode === 'wireframe') {
        const page = await createKnowledgePackageFromArchive({ prisma, provider }, {
          actor, space, parentPageId: parentPageId ?? null, filename, bytes, auditRequest: context.auditRequest,
        })
        return { pageId: page.id, spaceId: page.spaceId, parentPageId: page.parentPageId, title: page.title,
          versionId: page.latestVersion?.id ?? null, attachmentId: null, kind: page.kind, revision: page.revision }
      }
      const outcome = await createKnowledgeFilePage({ prisma, provider, fileService }, {
        actor, space, filename, mime: archiveMode === 'extract' ? 'application/zip' : input.mime as string,
        body: Object.assign(Readable.from([bytes]), { truncated: false }),
        parentPageId, auditRequest: context.auditRequest,
      })
      if (outcome.kind === 'truncated') return { code: 'FILE_TOO_LARGE', error: 'File exceeds the upload limit.' }
      const page = outcome.row
      const receipt = { pageId: page.id, spaceId: page.spaceId, parentPageId: page.parentPageId,
        title: page.title, versionId: page.latestVersion?.id ?? null, attachmentId: outcome.attachmentId }
      if (archiveMode !== 'extract') return receipt
      const extraction = await extractKnowledgeArchive({ prisma, provider, fileService },
        { actor, space, parentPageId: page.parentPageId, filename, bytes })
      if ('error' in extraction) {
        return { ...receipt, persisted: true, code: extraction.code, error: extraction.error }
      }
      return { ...receipt, extraction }
    } catch (error) {
      if (error instanceof KnowledgeInferenceOriginError) {
        return {
          code: error.code, error: 'Knowledge indexing requires an originating user and active team context.',
        }
      }
      if (error instanceof KnowledgePackageImportError) return { code: 'PACKAGE_INVALID', error: error.message }
      const cause = error instanceof KnowledgeFileRowError ? error.cause : error
      if (isKnowledgeConflictError(cause)) {
        return { code: 'KNOWLEDGE_MUTATION_CONFLICT', error: cause.message }
      }
      if (!(error instanceof KnowledgeFileRowError)) throw error
      return { code: 'KNOWLEDGE_PAGE_INVALID', error: 'File node could not be created.' }
    }
  })
}

/** Original bytes are editable for every uploaded format; no extracted-text conversion is written back. */
export const documentFileTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_doc_file_create', title: 'Upload a file to Documents', effect: 'write',
    description: 'Create a Documents file up to 10 MiB. Supply sizeBytes and optional sha256 for a single-use PUT '
      + 'that returns the pageId, or contentBase64 for small files. '
      + 'Use nessie_space_list to find the destination and optionally give a folder page id as parentPageId. '
      + 'Set archiveMode to keep (default) to store the original file, extract to also unpack a .zip into a sibling '
      + 'folder, or wireframe to import a .wf.zip up to 8 MiB as an editable package. If extraction fails after upload, '
      + 'the error includes persisted: true and the saved pageId and versionId. Retry extraction from that file in Documents.',
    inputSchema: { spaceId: z.string().uuid(), parentPageId: z.string().uuid().optional(),
      filename: z.string().trim().min(1).max(255)
        .refine(value => !/[/\\\p{Cc}]/u.test(value), 'Supply a filename without a path or control characters.'),
      mime: z.string().trim().max(255).regex(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/),
      archiveMode: z.enum(['keep', 'extract', 'wireframe']).optional(),
      ...binaryFields, contentBase64: base64.optional() },
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_write')
      return createDocumentUpload(context, input)
    },
  },
  {
    name: 'nessie_doc_source_read', title: 'Read original document bytes', effect: 'read',
    description: 'Read an uploaded document’s original bytes, including PDF, Word, Excel, PowerPoint, images '
      + 'and text files. For UTF-8 HTML, supply find to locate literal text and return a short excerpt. Otherwise returns bounded base64 chunks of one pinned version. Decode and edit with a format-aware '
      + 'tool, then save with nessie_doc_source_update. Native spreadsheets use nessie_sheet_*; wireframes use '
      + 'nessie_doc_package_read/edit. Never replace binary bytes with their extracted text.',
    inputSchema: { pageId: z.string().uuid(), versionId: z.string().uuid().optional(),
      draftRevision: draftRevision.optional(),
      find: literal.optional(), offset: z.number().int().min(0).max(MCP_ATTACHMENT_MAX_BYTES).optional(),
      limit: z.number().int().min(1).max(12000).optional() },
    run: async (context, input) => {
      const admitted = await openMcpDocument(context, input.pageId as string, 'read')
      if ('error' in admitted) return admitted
      const { page } = admitted
      if (page.kind !== 'file' || page.publishedReadOnly) return { error: 'This document has no accessible original file.' }
      if (!context.fileService) return { error: 'File storage is unavailable.' }
      const versionId = typeof input.versionId === 'string' ? input.versionId : page.latestVersion?.id
      if (Number(input.offset ?? 0) > 0 && input.versionId === undefined) {
        return { error: 'Continuation requires the versionId from the first read.' }
      }
      // Only the fully admitted current version is offered. Historical-source access is not implied by a page grant.
      const revision = page.latestVersion?.draftRevision ?? 0
      if (!versionId || versionId !== page.latestVersion?.id || !page.latestVersion.attachmentId
        || (input.draftRevision !== undefined && input.draftRevision !== revision)
        || (input.versionId !== undefined && input.draftRevision === undefined && revision > 0)) {
        return { error: 'The document changed. Read its current version again.', retryable: true }
      }
      if (input.find !== undefined) {
        if (!input.find || input.offset !== undefined || input.limit !== undefined) {
          return { error: 'Supply a nonempty find without offset or limit.' }
        }
        const match = await locateHtmlLiteral(context.fileService, page.latestVersion.attachmentId,
          page.organizationId, input.find as string)
        if ('error' in match) return match
        let start = Math.max(0, match.start - 256)
        let end = Math.min(match.bytes.length, match.end + 256)
        while ((match.bytes[start]! & 0xc0) === 0x80) start++
        while (end < match.bytes.length && (match.bytes[end]! & 0xc0) === 0x80) end++
        return { versionId, draftRevision: revision, excerpt: match.bytes.toString('utf8', start, end), offset: match.start,
          ambiguous: match.ambiguous }
      }
      const offset = Number(input.offset ?? 0)
      const limit = Number(input.limit ?? 12000)
      const opened = await context.fileService.openStream(page.latestVersion.attachmentId, page.organizationId,
        { start: offset, end: offset + limit - 1 })
      if (!opened) return { error: 'The original document bytes are unavailable.' }
      const sizeBytes = Number(opened.attachment.sizeBytes)
      if (sizeBytes > MCP_ATTACHMENT_MAX_BYTES) {
        opened.stream.destroy()
        return { error: 'Original document exceeds the 10 MiB MCP source limit.' }
      }
      if (offset > sizeBytes) { opened.stream.destroy(); return { error: 'Offset is past the end of this file.' } }
      let bytes: Buffer
      try {
        bytes = await collectStream(opened.stream)
      } finally { opened.stream.destroy() }
      return { versionId, draftRevision: revision, attachmentId: opened.attachment.id,
        filename: opened.attachment.filename, mime: opened.attachment.mime, sizeBytes,
        offset, contentBase64: bytes.toString('base64'),
        nextOffset: offset + bytes.length < sizeBytes ? offset + bytes.length : null }
    },
  },
  {
    name: 'nessie_doc_source_update', title: 'Save edited document bytes', effect: 'write',
    description: 'Save an uploaded document’s draft in its original format, up to 10 MiB. '
      + 'For UTF-8 HTML, send a unique literal find and replace (empty to delete), up to 12000 bytes each. Otherwise supply the complete edited file as base64 and the file’s versionId and draftRevision as baseVersionId and baseDraftRevision. The filename, MIME '
      + 'and document identity stay the same. A newer version refuses the write; read again and adapt. '
      + 'Use a format-aware editor for binary documents. An agent\'s AGENTS.md and personality.md (see coreDocuments '
      + 'in nessie_agent_get) stay Markdown files of that name, and only a person who may edit the agent may save them.',
    inputSchema: { pageId: z.string().uuid(), baseVersionId: z.string().uuid(),
      baseDraftRevision: draftRevision.optional(), find: literal.optional(),
      replace: literal.optional(), contentBase64: base64.optional() },
    run: async (context, input) => {
      const admitted = await openMcpEditableDocument(context, input.pageId as string)
      if ('error' in admitted) return admitted
      const { page } = admitted
      if (page.kind !== 'file') return { error: 'Use this document kind’s native editing tools.' }
      if (!context.fileService) return { error: 'File storage is unavailable.' }
      const { core } = admitted
      if (!page.latestVersion?.attachmentId || page.latestVersion.id !== input.baseVersionId
        || (page.latestVersion.draftRevision ?? 0) !== (input.baseDraftRevision ?? 0)) {
        return { error: 'The document changed. Read its current version again.', retryable: true }
      }
      let bytes: Buffer
      if (input.find !== undefined || input.replace !== undefined) {
        if (!input.find || typeof input.replace !== 'string' || input.contentBase64 !== undefined) {
          return { error: 'Supply a nonempty find and a replacement together, without contentBase64.' }
        }
        const match = await locateHtmlLiteral(context.fileService, page.latestVersion.attachmentId,
          page.organizationId, input.find as string)
        if ('error' in match) return match
        if (match.ambiguous) return { error: 'Multiple matches. Include more surrounding text in find.' }
        const replacement = Buffer.from(input.replace)
        if (match.bytes.length - (match.end - match.start) + replacement.length > MCP_ATTACHMENT_MAX_BYTES) {
          return { error: 'Document exceeds the 10 MiB MCP upload limit.' }
        }
        bytes = Buffer.concat([match.bytes.subarray(0, match.start), replacement, match.bytes.subarray(match.end)])
      } else {
        const parsed = base64.safeParse(input.contentBase64)
        if (!parsed.success) return { error: 'contentBase64 must contain a complete base64 file of at most 10 MiB.' }
        bytes = Buffer.from(parsed.data, 'base64')
        if (bytes.toString('base64') !== parsed.data) return { error: 'contentBase64 is not canonical base64.' }
        if (bytes.length > MCP_ATTACHMENT_MAX_BYTES) return { error: 'Document exceeds the 10 MiB MCP upload limit.' }
      }
      const attachment = await context.prisma.attachment.findFirst({
        where: { id: page.latestVersion.attachmentId, organizationId: page.organizationId },
        select: { filename: true, mime: true },
      })
      if (!attachment) return { error: 'The original document is unavailable.' }
      if (core && (!isMarkdownAttachment(attachment) || attachment.filename !== coreDocumentFilename(core.role))) {
        return { code: 'AGENT_CORE_FILE_REQUIRED',
          error: `Required agent instructions must remain the Markdown file ${coreDocumentFilename(core.role)}` }
      }
      if (core && bytes.length > MARKDOWN_IMPORT_MAX_BYTES) {
        return { code: 'FILE_TOO_LARGE', error: 'Markdown document exceeds the import limit.' }
      }
      try {
        const outcome = await writeKnowledgeFileVersion({ actor: context.actorContext,
          body: Object.assign(Readable.from([bytes]), { truncated: false }), fileService: context.fileService,
          filename: attachment.filename, mime: attachment.mime, markdown: isMarkdownAttachment(attachment),
          page, prisma: context.prisma, provider: context.knowledge!.provider,
          expectedLatestVersionId: input.baseVersionId as string,
          expectedDraftRevision: (input.baseDraftRevision as number | undefined) ?? 0,
        })
        if (outcome.kind === 'truncated') return { error: 'The document exceeds the upload limit.' }
        await emitAuditEvent(context.prisma, { action: 'kb.page.updated', actorContext: context.actorContext,
          metadata: { via: 'mcp_agent_credential', versionId: outcome.row.id }, outcome: 'success',
          resourceId: page.id, resourceType: 'knowledge_page' })
        const { id, pageId, versionNumber, attachmentId, draftRevision } = outcome.row
        return { version: { id, pageId, versionNumber, attachmentId, draftRevision }, persisted: true,
          ...(core ? { published: false, next: 'The agent still uses the published file. Review the draft on About '
            + 'or send the person to aboutPath from nessie_agent_get to choose the version in Nessie.' } : {}) }
      } catch (error) {
        if (error instanceof KnowledgeFileRowError && error.cause instanceof KnowledgeFileVersionConflictError) {
          return { error: 'The document changed. Read its current version again.', retryable: true }
        }
        throw error
      }
    },
  },
]

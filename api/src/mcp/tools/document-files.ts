import { Readable } from 'node:stream'
import { isAgentCoreDocumentPage, isMarkdownAttachment, KnowledgeFileVersionConflictError } from '@nessie/knowledge'
import { z } from 'zod'
import { emitAuditEvent } from '../../services/audit.js'
import { KnowledgeFileRowError } from '../../services/knowledge-file-store.js'
import { writeKnowledgeFileVersion } from '../../services/knowledge-file-version.js'
import type { McpToolDefinition } from '../tool-context.js'
import { openMcpDocument } from './document-access.js'
import { MCP_ATTACHMENT_MAX_BYTES } from './task-activity.js'

const base64 = z.string().max(Math.ceil(MCP_ATTACHMENT_MAX_BYTES / 3) * 4)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/).refine(value => value.length % 4 === 0)

/** Original bytes are editable for every uploaded format; no extracted-text conversion is written back. */
export const documentFileTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_doc_source_read', title: 'Read original document bytes', effect: 'read',
    description: 'Read an uploaded document’s original bytes, including PDF, Word, Excel, PowerPoint, images '
      + 'and text files. Returns bounded base64 chunks of one pinned version. Decode and edit with a format-aware '
      + 'tool, then save with nessie_doc_source_update. Native spreadsheets use nessie_sheet_*; wireframes use '
      + 'nessie_doc_package_read/edit. Never replace binary bytes with their extracted text.',
    inputSchema: { pageId: z.string().uuid(), versionId: z.string().uuid().optional(),
      offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(12000).optional() },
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
      if (!versionId || versionId !== page.latestVersion?.id || !page.latestVersion.attachmentId) {
        return { error: 'The document changed. Read its current version again.', retryable: true }
      }
      const opened = await context.fileService.openStream(page.latestVersion.attachmentId, page.organizationId)
      if (!opened) return { error: 'The original document bytes are unavailable.' }
      const offset = Number(input.offset ?? 0)
      const limit = Number(input.limit ?? 12000)
      const sizeBytes = Number(opened.attachment.sizeBytes)
      if (sizeBytes > MCP_ATTACHMENT_MAX_BYTES) {
        opened.stream.destroy()
        return { error: 'Original document exceeds the 10 MiB MCP source limit.' }
      }
      if (offset > sizeBytes) { opened.stream.destroy(); return { error: 'Offset is past the end of this file.' } }
      const chunks: Buffer[] = []
      let cursor = 0
      try {
        for await (const chunk of opened.stream) {
          const bytes = Buffer.from(chunk as Uint8Array)
          const start = Math.max(0, offset - cursor)
          const end = Math.min(bytes.length, offset + limit - cursor)
          if (end > start) chunks.push(bytes.subarray(start, end))
          cursor += bytes.length
          if (cursor >= offset + limit) break
        }
      } finally { opened.stream.destroy() }
      const bytes = Buffer.concat(chunks)
      return { versionId, filename: opened.attachment.filename, mime: opened.attachment.mime, sizeBytes,
        offset, contentBase64: bytes.toString('base64'),
        nextOffset: offset + bytes.length < sizeBytes ? offset + bytes.length : null }
    },
  },
  {
    name: 'nessie_doc_source_update', title: 'Save edited document bytes', effect: 'write',
    description: 'Save a new version of any uploaded document in its original format, up to 10 MiB. '
      + 'Supply the complete edited file as base64 and the versionId read as baseVersionId. The filename, MIME '
      + 'and document identity stay the same. A newer version refuses the write; read again and adapt. '
      + 'Use a format-aware editor for binary documents. Active agent instructions require their dedicated human editor.',
    inputSchema: { pageId: z.string().uuid(), baseVersionId: z.string().uuid(), contentBase64: base64 },
    run: async (context, input) => {
      const admitted = await openMcpDocument(context, input.pageId as string, 'write')
      if ('error' in admitted) return admitted
      const { page } = admitted
      if (page.kind !== 'file') return { error: 'Use this document kind’s native editing tools.' }
      if (!context.fileService) return { error: 'File storage is unavailable.' }
      if (await isAgentCoreDocumentPage(context.prisma, page.id)) {
        return { error: 'Active agent instructions require their dedicated human editor.' }
      }
      if (!page.latestVersion?.attachmentId || page.latestVersion.id !== input.baseVersionId) {
        return { error: 'The document changed. Read its current version again.', retryable: true }
      }
      const parsed = base64.safeParse(input.contentBase64)
      if (!parsed.success) return { error: 'contentBase64 must contain a complete base64 file of at most 10 MiB.' }
      const bytes = Buffer.from(parsed.data, 'base64')
      if (bytes.toString('base64') !== parsed.data) return { error: 'contentBase64 is not canonical base64.' }
      if (bytes.length > MCP_ATTACHMENT_MAX_BYTES) return { error: 'Document exceeds the 10 MiB MCP upload limit.' }
      const attachment = await context.prisma.attachment.findFirst({
        where: { id: page.latestVersion.attachmentId, organizationId: page.organizationId },
        select: { filename: true, mime: true },
      })
      if (!attachment) return { error: 'The original document is unavailable.' }
      try {
        const outcome = await writeKnowledgeFileVersion({ actor: context.actorContext,
          body: Object.assign(Readable.from([bytes]), { truncated: false }), fileService: context.fileService,
          filename: attachment.filename, mime: attachment.mime, markdown: isMarkdownAttachment(attachment),
          page, prisma: context.prisma, provider: context.knowledge!.provider,
          expectedLatestVersionId: input.baseVersionId as string,
        })
        if (outcome.kind === 'truncated') return { error: 'The document exceeds the upload limit.' }
        await emitAuditEvent(context.prisma, { action: 'kb.page.updated', actorContext: context.actorContext,
          metadata: { via: 'mcp_agent_credential', versionId: outcome.row.id }, outcome: 'success',
          resourceId: page.id, resourceType: 'knowledge_page' })
        const { id, pageId, versionNumber, attachmentId } = outcome.row
        return { version: { id, pageId, versionNumber, attachmentId }, persisted: true }
      } catch (error) {
        if (error instanceof KnowledgeFileRowError && error.cause instanceof KnowledgeFileVersionConflictError) {
          return { error: 'The document changed. Read its current version again.', retryable: true }
        }
        throw error
      }
    },
  },
]

import { Readable } from 'node:stream'

import { attributionFromActorContext, FileTooLargeError, QuotaExceededError } from '@nessie/runtime'
import { detectSecrets, type AuthorizedActionContext } from '@nessie/schemas'
import type { TableExportFile } from '@nessie/team-data'
import type { TableToolTransfer } from '@nessie/team-data/tools'
import { z } from 'zod'

import { resolveTableImportSource, tableImportSourceDeps } from '../../services/tables/import-source.js'
import type { McpToolContext } from '../tool-context.js'
import { documentViewer } from './document-access.js'
import { MCP_ATTACHMENT_MAX_BYTES } from './task-activity.js'

// What `nessie_table_import` and `nessie_table_export` add to the shared
// table tools: a paired program's file in, and the export's file out, the way
// the other MCP file tools take and return them. An import's source is a
// document or an upload the person may read, or a file sent inline within
// `MCP_ATTACHMENT_MAX_BYTES`. docs/plans/2026-11-17-team-databases/access-and-agents.md → "MCP tools"

export const inlineTableFileSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mime: z.string().trim().min(1).max(255).optional(),
  contentBase64: z.string().min(1).max(Math.ceil(MCP_ATTACHMENT_MAX_BYTES / 3) * 4),
  sheet: z.string().min(1).max(200).optional(),
}).strict()

/** The person's file reader for an import: their uploads, and the Documents they may read. */
export const mcpTableTransfer = (context: McpToolContext, actor: AuthorizedActionContext, teamId: string,
): TableToolTransfer | undefined => {
  const { fileService, knowledge } = context
  if (!fileService) return undefined
  const deps = tableImportSourceDeps({
    prisma: context.prisma, fileService, knowledge: knowledge && {
      buildDisclosureViewer: knowledge.buildDisclosureViewer,
      buildViewer: async () => (await documentViewer(context, knowledge)).viewer ?? null,
    },
    mayReadDocuments: async (person) =>
      (await context.checkPolicy(context.prisma, person, 'knowledge_page', 'read')).allowed,
  })
  return { importSource: (request) => resolveTableImportSource(deps, actor, teamId, request) }
}

type Refusal = { error: string; code?: string }

/**
 * An import's inline file, stored as the person's own upload so the import
 * reads it as any upload of theirs; the rest of the call is unchanged. A file
 * holding a credential is not stored, as at the upload route.
 */
export const storeInlineImportFile = async (
  context: McpToolContext, input: Record<string, unknown>,
): Promise<Record<string, unknown> | Refusal> => {
  const inline = inlineTableFileSchema.safeParse(input.source)
  if (!inline.success) return input
  if (!context.fileService) return { error: 'File storage is not available on this deployment.' }
  const bytes = Buffer.from(inline.data.contentBase64, 'base64')
  if (bytes.byteLength === 0) return { error: 'contentBase64 decoded to zero bytes.' }
  if (bytes.byteLength > MCP_ATTACHMENT_MAX_BYTES) return { error: 'Files sent through MCP are limited to 10 MiB.' }
  if (detectSecrets(bytes.toString('utf8')).length > 0) {
    return { error: 'A possible credential was found in this file, so it was not stored.' }
  }
  try {
    const { attachment } = await context.fileService.store({
      attribution: attributionFromActorContext(context.actorContext),
      organizationId: context.actorContext.tenant.organizationId,
      uploaderId: context.actorContext.actor.actorId,
      filename: inline.data.filename, mime: inline.data.mime ?? 'application/octet-stream',
      body: Readable.from(bytes),
    })
    const { contentBase64, filename, mime, ...rest } = inline.data
    void contentBase64
    void filename
    void mime
    return { ...input, source: { attachmentId: attachment.id, ...rest } }
  } catch (error) {
    if (error instanceof QuotaExceededError || error instanceof FileTooLargeError) return { error: error.message }
    throw error
  }
}

/** An export's file, stored for the person, answered with its id and download address as `nessie_sheet_export`. */
export const storeExportForPerson = async (
  context: McpToolContext, teamId: string, file: TableExportFile,
  table: { name: string; projectId: string | null },
): Promise<Record<string, unknown>> => {
  if (!context.fileService) return { error: 'File storage is not available on this deployment.' }
  const { attachment } = await context.fileService.store({
    attribution: attributionFromActorContext(context.actorContext),
    organizationId: context.actorContext.tenant.organizationId,
    uploaderId: context.actorContext.actor.actorId,
    filename: file.filename, mime: file.mime, body: file.body,
    scope: { projectId: table.projectId, teamId },
  })
  return { attachmentId: attachment.id, filename: file.filename, mime: file.mime, rows: file.rows,
    table: table.name, downloadUrl: `/api/attachments/${attachment.id}` }
}

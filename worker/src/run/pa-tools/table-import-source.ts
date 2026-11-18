import {
  openTableImportAttachment, resolveKnowledgeFileVersionSource, tableImportFormatOf, TaskSetSourceError,
  type TableImportFileFormat,
} from '@nessie/knowledge'
import type { TableImportSourceRequest } from '@nessie/schemas'
import { TeamDataRefusalError, type TableImportSource, type TableImportSourceReference } from '@nessie/team-data'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { buildSpaceViewerPrincipal } from './access.js'
import { admitAttachmentRead } from './attachment-read-access.js'
import { recordKnowledgeVersionRead } from './knowledge-basis.js'
import { loadReadableVersion, openReadablePage, resolveKnowledgeAccessViewers } from './knowledge-page-gate.js'
import { publishedOnlyKnowledgeRead } from './knowledge-read-selection.js'
import { requireConsumedSources } from './tool-message-basis.js'

/*
 * The file a `table_import` call names, for a run: an attachment the run may
 * read, admitted exactly as `attachment_read` admits it, or a document the
 * run may read, through the page and exact-version gates `kb_workbook_read`
 * uses. Either read records what it brings into the run's sink as those tools
 * do. The bytes are always immutable: the upload, or the file of the version
 * read, so a job that resumes reads what the preview read.
 * docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"
 */

const missing = () => new TeamDataRefusalError({ code: 'not_available', path: '/source',
  message: 'That file does not exist or is not available to you.' })

const unsupported = () => new TeamDataRefusalError({ code: 'unsupported_file', path: '/source',
  message: 'Tables import CSV, TSV and Excel (.xlsx) files.' })

const fromAttachment = async (
  context: BuiltinToolRuntimeContext, attachmentId: string,
): Promise<TableImportSourceReference> => {
  const attachment = await context.prisma.attachment.findFirst({
    where: { id: attachmentId, organizationId: String(context.channel.organizationId) },
  })
  if (!attachment) throw missing()
  try {
    await admitAttachmentRead(context, attachment)
  } catch {
    throw missing()
  }
  const format = tableImportFormatOf(attachment.filename, attachment.mime)
  if (!format) throw unsupported()
  return { kind: 'attachment', id: attachment.id, name: attachment.filename, format, attachmentId: attachment.id,
    versionId: null }
}

const fromPage = async (context: BuiltinToolRuntimeContext, pageId: string): Promise<TableImportSourceReference> => {
  const sink = requireConsumedSources(context)
  const access = await resolveKnowledgeAccessViewers(context)
  const readable = await openReadablePage(context, pageId, access)
  if ('refused' in readable) throw missing()
  const versionId = publishedOnlyKnowledgeRead(context)
    ? readable.page.publishedVersionId : readable.page.latestVersion?.id
  if (!versionId) throw missing()
  const version = await loadReadableVersion(context, readable, versionId)
  if ('refused' in version) throw missing()
  const principal = buildSpaceViewerPrincipal(context)
  if (principal.actorType !== 'user' && principal.actorType !== 'agent') throw missing()
  const organizationId = String(context.channel.organizationId)
  let resolved: Awaited<ReturnType<typeof resolveKnowledgeFileVersionSource>>
  try {
    resolved = await resolveKnowledgeFileVersionSource({ prisma: context.prisma, organizationId,
      actorType: principal.actorType, viewer: access.viewer, disclosureViewer: access.disclosureViewer },
    { pageId, versionId })
  } catch (error) {
    if (error instanceof TaskSetSourceError) throw missing()
    throw error
  }
  recordKnowledgeVersionRead(context, version)
  sink.addAll(resolved.disclosure.basisScopes)
  for (const author of resolved.disclosure.disclosureSources) sink.addPrivateConversationSource(author)
  const attachment = await context.prisma.attachment.findFirst({
    where: { id: resolved.attachmentId, organizationId }, select: { filename: true, mime: true },
  })
  if (!attachment) throw missing()
  // A spreadsheet's saved version is its Excel rendition.
  const format: TableImportFileFormat | null = resolved.native ? 'xlsx'
    : tableImportFormatOf(attachment.filename, attachment.mime)
  if (!format) throw unsupported()
  return { kind: 'page', id: pageId, name: readable.page.title, format, attachmentId: resolved.attachmentId,
    versionId }
}

/** The source a call names, read as this run may read it, its read recorded in `context.consumedSources`. */
export const resolveRunImportSource = async (
  context: BuiltinToolRuntimeContext, request: TableImportSourceRequest,
): Promise<TableImportSource> => {
  const reference = 'attachmentId' in request
    ? await fromAttachment(context, request.attachmentId)
    : await fromPage(context, request.pageId)
  return { reference, ...openTableImportAttachment(fileServiceFor(context.prisma),
    String(context.channel.organizationId), reference) }
}

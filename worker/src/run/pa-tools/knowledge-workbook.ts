import { WorkbookAgentReadSchema } from '@nessie/schemas'
import { readWorkbookPreview, resolveKnowledgeFileVersionSource, TaskSetSourceError } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { MAX_TOOL_RESULT_CHARS } from '../tool-util.js'
import { buildSpaceViewerPrincipal } from './access.js'
import { openReadablePage, loadReadableVersion, resolveKnowledgeAccessViewers } from './knowledge-page-gate.js'
import { recordKnowledgeVersionRead } from './knowledge-basis.js'
import { publishedOnlyKnowledgeRead } from './knowledge-read-selection.js'
import { requireConsumedSources } from './tool-message-basis.js'

const MAX_WORKBOOK_RESULT_CHARS = MAX_TOOL_RESULT_CHARS - 4_000

/** Read the original file through the same bounded parser as Documents; expose only explicitly selected cells. */
export const runKbWorkbookReadTool = async (
  context: BuiltinToolRuntimeContext, input: unknown,
  dependencies: { files?: Pick<FileService, 'openStream'> } = {},
): Promise<ToolExecutionResult> => {
  const query = WorkbookAgentReadSchema.parse(input)
  const sink = requireConsumedSources(context)
  const answer = (value: unknown): ToolExecutionResult => ({
    toolName: 'kb_workbook_read', inputSummary: `pageId=${query.pageId} firstRow=${query.firstRow}`,
    outputPreview: JSON.stringify(value),
  })
  const access = await resolveKnowledgeAccessViewers(context)
  const readable = await openReadablePage(context, query.pageId, access)
  if ('refused' in readable) return answer({ error: readable.refused })
  const publishedOnly = publishedOnlyKnowledgeRead(context)
  const versionId = query.versionId
    ?? (publishedOnly ? readable.page.publishedVersionId : readable.page.latestVersion?.id)
  if (!versionId) return answer({ error: 'The workbook has no saved readable version.' })
  if (publishedOnly && versionId !== readable.page.publishedVersionId) {
    return answer({ error: 'Only the published version is admitted in this email review.' })
  }
  const version = await loadReadableVersion(context, readable, versionId)
  if ('refused' in version) return answer({ error: version.refused })
  const principal = buildSpaceViewerPrincipal(context)
  if (principal.actorType !== 'user' && principal.actorType !== 'agent') {
    return answer({ error: 'This workbook read requires an admitted user or agent.' })
  }
  try {
    const source = await resolveKnowledgeFileVersionSource({
      prisma: context.prisma, organizationId: String(context.channel.organizationId),
      actorType: principal.actorType,
      viewer: access.viewer, disclosureViewer: access.disclosureViewer,
    }, { pageId: query.pageId, versionId })
    recordKnowledgeVersionRead(context, version)
    sink.addAll(source.disclosure.basisScopes)
    for (const author of source.disclosure.disclosureSources) {
      sink.addPrivateConversationSource(author)
    }
    const files = dependencies.files ?? fileServiceFor(context.prisma)
    const read = async (firstRow: number, limit: number, sheet?: string) => {
      const opened = await files.openStream(source.attachmentId, String(context.channel.organizationId))
      if (!opened) throw new TaskSetSourceError('source_unavailable', 'The workbook bytes are unavailable.')
      return readWorkbookPreview(opened.stream, { firstRow, limit, sheet })
    }
    const header = await read(query.headerRow, 1, query.worksheet)
    const names = header.rows.find(row => row.number === query.headerRow)?.cells ?? []
    const available = names.map((name, index) => ({ index: index + 1, name }))
    const common = { pageId: query.pageId, versionId, worksheet: header.sheet,
      worksheets: header.sheets, headerRow: query.headerRow }
    if (!query.columns) {
      const result = { ...common, columns: available, rows: [],
        next: 'Choose columns by exact header name or one-based index, then pass versionId and worksheet back.' }
      if (JSON.stringify(result).length > MAX_WORKBOOK_RESULT_CHARS) {
        return answer({ error: 'The header is too large to return safely.' })
      }
      return answer(result)
    }
    const selected = query.columns.map(column => {
      const matches = typeof column === 'number' ? available.filter(entry => entry.index === column)
        : available.filter(entry => entry.name === column)
      if (matches.length !== 1) throw new TaskSetSourceError('invalid_mapping',
        'Choose an existing, unambiguous column from header discovery. Use its one-based index for duplicate names.')
      return matches[0]!
    })
    if (new Set(selected.map(column => column.index)).size !== selected.length) {
      return answer({ error: 'Choose each column once.' })
    }
    const preview = await read(query.firstRow, query.limit, header.sheet)
    const result = { ...common, columns: selected,
      rows: preview.rows.map(row => ({ number: row.number,
        cells: selected.map(column => row.cells[column.index - 1] ?? '') })),
      hasMore: preview.hasMore, nextRow: preview.hasMore ? query.firstRow + query.limit : null }
    if (JSON.stringify(result).length > MAX_WORKBOOK_RESULT_CHARS) {
      return answer({ pageId: query.pageId, versionId, worksheet: header.sheet,
        error: 'The selected cells exceed the tool response limit. Choose fewer rows or columns.' })
    }
    return answer(result)
  } catch (error) {
    if (error instanceof TaskSetSourceError) return answer({ error: error.message })
    throw error
  }
}

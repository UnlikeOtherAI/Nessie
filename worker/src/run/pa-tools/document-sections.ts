import type { Attachment } from '@prisma/client'
import { prepareDocumentSections, readDocumentSections } from '@nessie/knowledge'
import { DocumentReadControlsSchema, type DocumentReadInput, type DocumentSource } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { ToolArgumentsError } from '../tool-util.js'
import { researchDocumentStep } from '../../documents/research.js'

export const requestsDocumentSections = (input: DocumentReadInput): boolean =>
  input.action !== undefined || input.section !== undefined || input.query !== undefined
    || input.researchId !== undefined || input.question !== undefined || input.retry === true

/** The caller already admitted and recorded this exact file/version. */
export const readPreparedDocument = async (
  context: BuiltinToolRuntimeContext, file: Attachment, source: DocumentSource, raw: DocumentReadInput,
): Promise<string[]> => {
  const parsed = DocumentReadControlsSchema.safeParse(raw)
  if (!parsed.success) {
    const detail = parsed.error.issues.map(issue => {
      const path = issue.path.join('.')
      return path ? `${path}: ${issue.message}` : issue.message
    }).join('; ')
    throw new ToolArgumentsError(detail || 'Invalid document read controls.')
  }
  const input = parsed.data
  if (input.action === 'search' && !input.query) {
    throw new ToolArgumentsError('A literal phrase or keyword is required for search.')
  }
  if (input.action === 'notes' && !input.researchId) {
    throw new ToolArgumentsError('researchId is required to read saved findings.')
  }
  const extraction = await prepareDocumentSections(context.prisma, file, source, input.retry)
  if (input.action === 'research' || input.action === 'notes') {
    return [(await researchDocumentStep(context, extraction, input))]
  }
  const contents = await readDocumentSections(context.prisma, extraction.id,
    { section: input.section, take: input.action === 'search' ? 8 : 1, query: input.action === 'search' ? input.query : undefined })
  return [
    `preparation=${contents.status} sectionsPrepared=${contents.totalSections}`,
    `pagesPrepared=${contents.processedPages} totalPages=${contents.totalPages ?? 'unknown'}`,
    `nextSection=${contents.nextSection ?? 'none'} extractionComplete=${contents.complete}`,
    'This is a section read, not proof that the whole file was read. For a whole-file analysis use action=research.',
    ...(contents.error ? [`INCOMPLETE: ${contents.error}. Retry preparation with retry=true.`] : []),
    ...contents.sections.map(section => `--- section ${section.index}${section.page ? `; page ${section.page}` : ''}`
      + `; characters ${section.start}–${section.end} ---\n`
      + (input.action === 'search' ? `${section.matchExcerpt ?? section.text.slice(0, 1000)}\n`
        + `(match excerpt may continue into the next section; read section=${section.index} and its continuation)`
        : section.text)),
    ...(!contents.sections.length && !contents.complete
      ? ['Preparation is running in the background. Wait before continuing; do not claim the document is empty or complete.'] : []),
    ...(!contents.sections.length && contents.complete ? [input.action === 'search' ? 'No matching sections.' : 'No extracted text in this range.'] : []),
  ]
}

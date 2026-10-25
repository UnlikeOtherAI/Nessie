import type { Attachment } from '@prisma/client'
import { prepareDocumentSections, readDocumentSections } from '@nessie/knowledge'
import { DocumentReadControlsSchema, type DocumentReadInput, type DocumentSource } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { researchDocumentStep } from '../../documents/research.js'

export const requestsDocumentSections = (input: DocumentReadInput): boolean =>
  input.action !== undefined || input.section !== undefined || input.query !== undefined
    || input.researchId !== undefined || input.question !== undefined || input.retry === true

/** The caller already admitted and recorded this exact file/version. */
export const readPreparedDocument = async (
  context: BuiltinToolRuntimeContext, file: Attachment, source: DocumentSource, raw: DocumentReadInput,
): Promise<string[]> => {
  const input = DocumentReadControlsSchema.parse(raw)
  if (input.action === 'search' && !input.query) throw new Error('A literal phrase or keyword is required for search.')
  if (input.action === 'notes' && !input.researchId) throw new Error('researchId is required to read saved findings.')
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
      + (input.action === 'search' ? `${section.text.slice(Math.max(0, section.text.toLowerCase().indexOf(input.query!.toLowerCase()) - 200),
        Math.max(0, section.text.toLowerCase().indexOf(input.query!.toLowerCase()) - 200) + 1000)}\n(snippet; read section=${section.index} for its full contents)`
        : section.text)),
    ...(!contents.sections.length && !contents.complete
      ? ['Preparation is running in the background. Wait before continuing; do not claim the document is empty or complete.'] : []),
    ...(!contents.sections.length && contents.complete ? [input.action === 'search' ? 'No matching sections.' : 'No extracted text in this range.'] : []),
  ]
}

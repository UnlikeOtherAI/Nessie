import { admitKnowledgeEmbeddingSourceInTransaction } from '@nessie/db'
import { classifyUpload } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import { extractOfficeText } from '../../documents/office-text.js'
import { DocumentOcrError, extractPdfDocument } from '../../documents/pdf-extraction.js'
import { readDocumentBytes } from '../../documents/source.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { toolDocumentOcr } from './document-ocr.js'

/** Called only after the exact version's space, disclosure and provenance gates. */
export const readKnowledgeDocumentContent = async (
  context: BuiltinToolRuntimeContext,
  input: { attachmentId: string; versionId: string; filename: string; mime: string },
  files: FileService,
): Promise<string> => {
  const kind = classifyUpload(input.filename, input.mime)
  if (kind === 'unsupported') return `No text reader is available for ${input.filename} (${input.mime}).`
  const organizationId = String(context.channel.organizationId)
  const opened = await files.openStream(input.attachmentId, organizationId)
  if (!opened) return '(Document attachment bytes are unavailable.)'
  const bytes = await readDocumentBytes(opened.stream)
  if (kind === 'text') return bytes.toString('utf8').slice(0, 500_000)
  if (kind !== 'pdf') return extractOfficeText(bytes, input.filename, input.mime)
  const ocr = toolDocumentOcr(context)
  const render = (pages: string[]): string => pages
    .map((text, index) => `--- page ${index + 1} ---\n${text}`).join('\n\n').slice(0, 500_000)
  try {
    const pdf = await extractPdfDocument(bytes, async (source, pages) => {
      const admitted = await context.prisma.$transaction(tx => admitKnowledgeEmbeddingSourceInTransaction(tx, {
        organizationId, versionId: input.versionId,
      }))
      if (!admitted) throw new Error('This private document cannot be sent to external OCR.')
      return ocr(source, pages)
    })
    return render(pdf.pages)
  } catch (error) {
    if (!(error instanceof DocumentOcrError)) throw error
    return 'INCOMPLETE: OCR could not finish. Do not treat this as the whole document; retry this read.\n'
      + (error.partial ? render(error.partial.pages) : '')
  }
}

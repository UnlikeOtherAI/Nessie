import { isPdfPasswordError, readPdfPages, type PdfPages } from '../pdf-text.js'

export type DocumentOcr = (bytes: Buffer, pageIndexes?: number[]) => Promise<Map<number, string>>

export class DocumentOcrError extends Error {
  constructor(readonly partial: PdfPages | null, options: ErrorOptions) {
    super('Some PDF content requires OCR, but OCR could not finish. Retry this read.', options)
  }
}

/** Retain readable local pages; recognize only pages with substantial missing content. */
export const extractPdfDocument = async (
  bytes: Buffer, ocr: DocumentOcr, maxPages = 1_000,
): Promise<PdfPages> => {
  let pdf: PdfPages
  try {
    pdf = await readPdfPages(bytes, maxPages, true)
  } catch (error) {
    if (isPdfPasswordError(error)) throw error
    // A PDF unsupported by the local parser can still be understood by OCR.
    let recovered: Map<number, string>
    try {
      recovered = await ocr(bytes)
    } catch (cause) {
      throw new DocumentOcrError(null, { cause })
    }
    const last = Math.max(-1, ...recovered.keys())
    return { pageCount: last + 1,
      pages: Array.from({ length: Math.min(maxPages, last + 1) }, (_, index) => recovered.get(index) ?? '') }
  }
  if (pdf.pageCount > maxPages && maxPages === 1_000) {
    throw new Error('Document extraction supports up to 1000 PDF pages; split this document into smaller files.')
  }
  const indexes = pdf.ocrPageIndexes ?? []
  if (indexes.length === 0) return pdf
  let recovered: Map<number, string>
  try {
    recovered = await ocr(bytes, indexes)
  } catch (cause) {
    throw new DocumentOcrError(pdf, { cause })
  }
  for (const index of indexes) {
    const text = recovered.get(index)
    if (text === undefined) throw new Error(`OCR did not return requested page ${index + 1}.`)
    // Keep the exact native text as well: OCR must never erase extractable content.
    const local = pdf.pages[index] ?? ''
    pdf.pages[index] = local.trim() && text.trim() !== local.trim()
      ? `${local}\n\n[Optically recognized content]\n${text}` : text || local
  }
  return pdf
}

import { isPdfPasswordError, readPdfPages, type PdfPages } from '../../pdf-text.js'
import { DocumentOcrError, extractPdfDocument, type DocumentOcr } from '../../documents/pdf-extraction.js'
import { MAX_TOOL_RESULT_CHARS } from '../tool-util.js'

/**
 * A PDF's text as `attachment_read` returns it: page by page, through the
 * parser Knowledge indexes uploads with, and bounded — saying plainly where it
 * stopped, and saying so when there is no text to read at all (a scan, which
 * a person has to read).
 */

/** Pages read from the front of a document; the rest are counted, not read. */
export const PDF_READ_MAX_PAGES = 40

/**
 * The page text one answer carries. The loop cuts every tool result to
 * `MAX_TOOL_RESULT_CHARS` from the middle (`truncateToolResult`), which would
 * drop whole pages without saying which; this stays under that cut with room
 * for the file's details and the notes, so the stop is always said here.
 */
export const PDF_READ_MAX_TEXT_CHARS = MAX_TOOL_RESULT_CHARS - 2_000

const pagesWord = (count: number): string => (count === 1 ? '1 page' : `${count} pages`)

const firstPages = (shown: number): string => (shown === 1 ? 'page 1' : `pages 1–${shown}`)

/** The content lines for pages already read: a header naming what is shown, then each page. */
export const renderPdfPages = (
  pdf: PdfPages,
  maxTextChars: number = PDF_READ_MAX_TEXT_CHARS,
): string[] => {
  if (pdf.pageCount === 0) return ['content=(this PDF has no pages)']
  const read = pdf.pages.length
  if (pdf.pages.every((text) => text.trim().length === 0)) {
    const where = read === pdf.pageCount
      ? `its ${pagesWord(pdf.pageCount)}`
      : `${firstPages(read)} of ${pdf.pageCount}`
    return [
      `content=(no text layer: ${where} ${read === 1 ? 'holds' : 'hold'} no text — this PDF is a scan or `
      + 'pictures of pages, so nothing here can be read as text. Flag it for a person to read.)',
    ]
  }

  const blocks: string[] = []
  let used = 0
  let cutShort = false
  let firstPageCut = false
  for (const [index, text] of pdf.pages.entries()) {
    const body = text.trim().length > 0 ? text.trim() : '(no text layer on this page)'
    const block = `--- page ${index + 1} ---\n${body}`
    if (used + block.length > maxTextChars) {
      cutShort = true
      if (blocks.length === 0) {
        // A first page longer than the whole budget still shows its beginning.
        blocks.push(block.slice(0, maxTextChars))
        firstPageCut = true
      }
      break
    }
    blocks.push(block)
    used += block.length + 1
  }

  const range = `${firstPages(blocks.length)} of ${pdf.pageCount}`
  const header = firstPageCut
    ? `content (showing the beginning of page 1 of ${pdf.pageCount} — the rest did not fit in one answer):`
    : cutShort
      ? `content (showing ${range} — the rest did not fit in one answer):`
      : blocks.length < pdf.pageCount
        ? `content (showing ${range} — only the first ${PDF_READ_MAX_PAGES} pages are read):`
        : `content (${range}):`
  return [header, ...blocks]
}

/** Read a PDF's bytes into content lines, or a line saying why it cannot be read. */
export const readPdfContent = async (bytes: Buffer, ocr?: DocumentOcr): Promise<string[]> => {
  let pdf: PdfPages
  try {
    pdf = ocr ? await extractPdfDocument(bytes, ocr, PDF_READ_MAX_PAGES)
      : await readPdfPages(bytes, PDF_READ_MAX_PAGES)
  } catch (error) {
    if (error instanceof DocumentOcrError) {
      return [
        'contentNote=INCOMPLETE: some pages need OCR, which could not finish. '
        + 'Do not treat the text below as the complete document; retry this read.',
        ...(error.cause instanceof Error ? [`ocrError=${error.cause.message.slice(0, 300)}`] : []),
        ...(error.partial ? renderPdfPages(error.partial) : ['content=(no text could be extracted locally)']),
      ]
    }
    return [isPdfPasswordError(error)
      ? 'content=(this PDF is password-protected, so it cannot be read here. Ask the person for a copy without a password.)'
      : 'content=(this file could not be read as a PDF: it may be damaged. Ask the person to check it.)']
  }
  return renderPdfPages(pdf)
}

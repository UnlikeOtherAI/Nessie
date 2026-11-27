import type { Readable } from 'node:stream'

import { createDocumentOcr, type DocumentOcrOptions } from './documents/mistral-ocr.js'
import { DocumentOcrError, extractPdfDocument } from './documents/pdf-extraction.js'
import { readDocumentBytes } from './documents/source.js'
import { parseAttachmentTextRange, readAttachmentText, type AttachmentTextRange } from './run/pa-tools/attachment-text.js'
import { documentReadKind, readDocumentBytesAsText } from './run/pa-tools/document-bytes-text.js'

export { documentReadKind }

/** Extract an already authorized attachment with the runtime's local readers. */
export const readLocalAttachmentContent = async (
  stream: Readable, file: { filename: string; mime: string }, input: AttachmentTextRange,
): Promise<string[]> => {
  const range = parseAttachmentTextRange(input)
  try {
    if (documentReadKind(file.filename, file.mime) === 'text') return (await readAttachmentText(stream, range)).lines
    const bytes = await readDocumentBytes(stream)
    return await readDocumentBytesAsText(undefined, { ...file, bytes }, range)
  } finally { stream.destroy() }
}

/**
 * The text of a PDF's first pages, for a product service that has already
 * authorized the file. Pages without usable text go to the metered OCR service
 * when this deployment has one; otherwise, and for a damaged or
 * password-protected file, only what the file itself holds is returned.
 */
export const readPdfDocumentText = async (
  bytes: Buffer, options: { maxPages: number; ocr: DocumentOcrOptions },
): Promise<string> => {
  const text = (pages: string[]) => pages.join('\n\n').trim()
  try {
    return text((await extractPdfDocument(bytes, createDocumentOcr(options.ocr), options.maxPages)).pages)
  } catch (error) {
    return error instanceof DocumentOcrError ? text(error.partial?.pages ?? []) : ''
  }
}

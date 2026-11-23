import { Readable } from 'node:stream'

import { classifyUpload } from '@nessie/knowledge'

import { extractOfficeText } from '../../documents/office-text.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { readPdfContent } from './attachment-pdf.js'
import { readAttachmentText, type parseAttachmentTextRange } from './attachment-text.js'
import { toolDocumentOcr } from './document-ocr.js'

/**
 * The one way a tool turns a file's bytes into bounded text: the classifier
 * Knowledge extracts uploads by, the PDF reader, the sandboxed Office/iWork
 * readers and the character-range text reader
 * (docs/standards/document-extraction.md). `attachment_read` and the
 * OneDrive and SharePoint readers share it.
 */

export const isTextLikeMime = (mime: string): boolean =>
  mime.startsWith('text/')
  || mime === 'application/json'
  || mime === 'application/xml'
  || mime.endsWith('+json')
  || mime.endsWith('+xml')

export type DocumentReadKind = 'pdf' | 'document' | 'text' | 'binary'

/** Which reader a file takes, by its type or its name. */
export const documentReadKind = (filename: string, mime: string): DocumentReadKind => {
  const kind = classifyUpload(filename, mime)
  if (kind === 'pdf') return 'pdf'
  if (kind === 'docx' || kind === 'document') return 'document'
  if (kind === 'text' || isTextLikeMime(mime)) return 'text'
  return 'binary'
}

/** Read already-loaded bytes as content lines: PDF by page, the rest by character range. */
export const readDocumentBytesAsText = async (
  context: BuiltinToolRuntimeContext | undefined,
  input: { bytes: Buffer; filename: string; mime: string },
  range: ReturnType<typeof parseAttachmentTextRange>,
): Promise<string[]> => {
  const kind = documentReadKind(input.filename, input.mime)
  if (kind === 'binary') return ['content=(binary file; metadata only)']
  if (kind === 'pdf') return readPdfContent(input.bytes, context ? toolDocumentOcr(context) : undefined)
  const text = kind === 'document'
    ? await extractOfficeText(input.bytes, input.filename, input.mime)
    : input.bytes
  return (await readAttachmentText(Readable.from([text]), range)).lines
}

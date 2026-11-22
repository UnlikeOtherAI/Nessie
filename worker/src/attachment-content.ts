import type { Readable } from 'node:stream'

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

import type { Readable } from 'node:stream'
import { KNOWLEDGE_EXTRACT_MAX_ATTACHMENT_BYTES } from '@nessie/schemas'

/** Enforce the bound against actual stored bytes, as well as attachment metadata. */
export const readDocumentBytes = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk as Uint8Array)
    size += bytes.length
    if (size > KNOWLEDGE_EXTRACT_MAX_ATTACHMENT_BYTES) {
      stream.destroy()
      throw new Error('Document exceeds the 20 MiB extraction limit.')
    }
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

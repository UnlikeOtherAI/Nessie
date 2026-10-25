import type { Readable } from 'node:stream'
import { DIRECT_DOCUMENT_READ_MAX_BYTES } from '@nessie/schemas'

/** Enforce the bound against actual stored bytes, as well as attachment metadata. */
export const readDocumentBytes = async (
  stream: Readable, maxBytes = DIRECT_DOCUMENT_READ_MAX_BYTES,
): Promise<Buffer> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk as Uint8Array)
    size += bytes.length
    if (size > maxBytes) {
      stream.destroy()
      throw new Error(`Document exceeds the ${maxBytes / 1024 / 1024} MiB extraction limit.`)
    }
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

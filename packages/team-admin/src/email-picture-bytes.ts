import type { Readable } from 'node:stream'

/** Stop reading when a response or stored object exceeds its byte budget. */
export const readEmailPictureBytes = async (stream: Readable, maxBytes: number): Promise<Buffer | null> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > maxBytes) return null
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

import type { Readable } from 'node:stream'

import { emailPictureByteLimit, isEmailPictureMime } from '@nessie/runtime'
import type { EmailMediaErrorCode } from '@nessie/schemas'

export const emailPictureSourceRefusal = (source: { mime: string; sizeBytes: bigint }): EmailMediaErrorCode | null => {
  if (!isEmailPictureMime(source.mime)) return 'EMAIL_PICTURE_UNSUPPORTED'
  if (source.sizeBytes < 1n) return 'EMAIL_PICTURE_UNAVAILABLE'
  return source.sizeBytes > emailPictureByteLimit(source.mime) ? 'EMAIL_PICTURE_TOO_LARGE' : null
}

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

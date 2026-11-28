import { createHash } from 'node:crypto'
import { collectStream, type FileService } from '@nessie/runtime'

export const cashOriginalSha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export async function readCashOriginal(
  files: FileService | null | undefined, organizationId: string,
  source: { original: Uint8Array | null; originalAttachmentId: string | null },
  expectedHash: string, alternateHash?: (bytes: Uint8Array) => string,
): Promise<Buffer> {
  const file = source.originalAttachmentId && await files?.openStream(source.originalAttachmentId, organizationId)
  let original: Buffer
  if (file) original = await collectStream(file.stream)
  else if (!source.originalAttachmentId && source.original) original = Buffer.from(source.original)
  else throw new Error('Finance original is missing from storage.')

  if (cashOriginalSha256(original) !== expectedHash && alternateHash?.(original) !== expectedHash)
    throw new Error('Finance original checksum mismatch.')
  return original
}

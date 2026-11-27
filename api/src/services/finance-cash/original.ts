import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Prisma, PrismaClient } from '@prisma/client'
import { attributionFromActorContext, collectStream, type FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

export type CashOriginal = (bytes: Buffer, filename: string) => string
type CashScope = { organizationId: string; teamId: string }

class CashOriginalRequired extends Error {
  constructor(readonly bytes: Buffer, readonly filename: string) {
    super('Finance source needs a stored original.')
  }
}

export async function withCashOriginal<T>(
  db: PrismaClient, files: FileService | undefined, actor: AuthorizedActionContext, scope: CashScope,
  write: (tx: Prisma.TransactionClient, attachOriginal: CashOriginal) => Promise<T>,
): Promise<T> {
  const withoutUpload = () => db.$transaction(tx => write(tx, (bytes, filename) => {
    throw new CashOriginalRequired(bytes, filename)
  }), { timeout: 30_000 })
  try {
    return await withoutUpload()
  } catch (required) {
    if (!(required instanceof CashOriginalRequired) || !files) throw required

    const alreadySaved = new Error('Finance source was saved while its file was uploading.')
    let result: { value: T } | undefined
    try {
      await files.store({
        organizationId: scope.organizationId, scope: { teamId: scope.teamId }, uploaderId: null,
        attribution: attributionFromActorContext(actor), filename: required.filename,
        // Finance serves the validated MIME from its own route. The private object keeps the source bytes.
        mime: 'application/octet-stream', body: Readable.from([required.bytes]),
        onStored: async (tx, attachment) => {
          let attached = false
          const value = await write(tx, () => {
            attached = true
            return attachment.id
          })
          // Roll back the extra attachment if a concurrent write already saved this source.
          if (!attached) throw alreadySaved
          result = { value }
        },
      })
    } catch (error) {
      if (error !== alreadySaved) throw error
      return withoutUpload()
    }
    if (!result) throw new Error('Finance source was not saved.')
    return result.value
  }
}

export async function readCashOriginal(
  files: FileService, organizationId: string,
  source: { original: Uint8Array | null; originalAttachmentId: string | null }, sha256: string,
): Promise<Uint8Array> {
  const file = source.originalAttachmentId && await files.openStream(source.originalAttachmentId, organizationId)
  const original = file ? await collectStream(file.stream) : source.original
  if (!original || createHash('sha256').update(original).digest('hex') !== sha256) {
    throw new Error('Finance original checksum mismatch.')
  }
  return original
}

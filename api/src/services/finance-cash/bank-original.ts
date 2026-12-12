import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Prisma, PrismaClient } from '@prisma/client'
import { attributionFromActorContext, FileTooLargeError, QuotaExceededError, type FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashError } from './values.js'

export const bankOriginalFilename = 'statement.csv'
export const bankStatementContentHash = (bytes: Uint8Array, quietPeriodEnd?: string) => {
  const hash = createHash('sha256').update(bytes)
  if (quietPeriodEnd) hash.update('\0' + quietPeriodEnd)
  return hash.digest('hex')
}

export type AttachBankOriginal = (bytes: Buffer, filename: string) => string
type CashScope = { organizationId: string; teamId: string }
const WRITE_TIMEOUT_MS = 30_000

class BankOriginalNeeded extends Error {
  constructor(readonly bytes: Buffer, readonly filename: string) {
    super('Bank statement requires a stored original')
  }
}

/** The file, usage, statement, retry key and any approval receipt commit together. */
export async function withBankOriginal<T>(db: PrismaClient, files: FileService | null | undefined,
  actor: AuthorizedActionContext, scope: CashScope,
  write: (tx: Prisma.TransactionClient, attach: AttachBankOriginal) => Promise<T>): Promise<T> {
  const withoutUpload = () => db.$transaction(tx => write(tx, (bytes, filename) => {
    throw new BankOriginalNeeded(bytes, filename)
  }), { timeout: WRITE_TIMEOUT_MS })
  try {
    return await withoutUpload()
  } catch (required) {
    if (!(required instanceof BankOriginalNeeded) || !files) throw required

    const raced = new Error('Bank statement was saved while its original was uploading')
    let result: { value: T } | undefined
    try {
      await files.store({ organizationId: scope.organizationId, scope: { teamId: scope.teamId }, uploaderId: null,
        attribution: { ...attributionFromActorContext(actor), teamId: scope.teamId },
        filename: required.filename, mime: 'application/octet-stream', body: Readable.from([required.bytes]),
        computeDigest: true, admissionTimeoutMs: WRITE_TIMEOUT_MS,
        onStored: async (tx, attachment, written) => {
          let attached = false
          const value = await write(tx as Prisma.TransactionClient, bytes => {
            if (written.contentDigest !== 'sha256:' + bankStatementContentHash(bytes))
              throw new Error('Bank statement original checksum mismatch')
            attached = true
            return attachment.id
          })
          if (!attached) throw raced
          result = { value }
        },
      })
    } catch (error) {
      if (error instanceof FileTooLargeError) throw new FinanceCashError('invalid')
      if (error !== raced && !(error instanceof QuotaExceededError)) throw error
      // A concurrent attempt can spend the last quota and save this very statement.
      try { return await withoutUpload() } catch (retry) {
        if (retry instanceof BankOriginalNeeded && error instanceof QuotaExceededError)
          throw new FinanceCashError('storage_quota')
        throw retry
      }
    }
    if (!result) throw new Error('Bank statement original was not stored')
    return result.value
  }
}

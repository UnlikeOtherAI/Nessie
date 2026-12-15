import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { cashOriginalSha256 } from '../finance-cash/original.js'
import { fenceFinanceLegalOriginal, requireRetainedOriginal } from '../finance-native-legal/custody.js'
import { FinanceCashError } from '../finance-cash/values.js'
import type { PackageScope } from './evidence.js'

export async function readRetainedTicket(db: PrismaClient, actor: AuthorizedActionContext, scope: PackageScope,
  attachmentId: string, holderId: string, includeBytes: boolean, expected?: string,
  pin?: { storageKey: string; sizeBytes: string }) {
  const ref = { attachmentId, source: { kind: 'ticket' as const, id: holderId } }
  const check = () => db.$transaction(async tx => {
    await fenceFinanceLegalOriginal({ tx, ...scope, actor }, ref)
    const file = await tx.financeRetainedFile.findUnique({ where: { attachmentId },
      select: { sha256: true,
        attachment: { select: { mime: true, filename: true, sizeBytes: true, storageKey: true } } } })
    if (!file || expected && file.sha256 !== expected || pin && (file.attachment.storageKey !== pin.storageKey
      || file.attachment.sizeBytes.toString() !== pin.sizeBytes)) throw new FinanceCashError('not_found')
    await requireRetainedOriginal(tx, actor, { ...ref, sha256: file.sha256 })
    return file
  })
  const file = await check()
  if (includeBytes) {
    const retained = await db.financeRetainedFile.findFirst({ where: { attachmentId, sha256: file.sha256,
      storageKey: file.attachment.storageKey, kind: 'ticket', holderId }, select: { bytes: true } })
    if (!retained || BigInt(retained.bytes.length) !== file.attachment.sizeBytes
      || cashOriginalSha256(retained.bytes) !== file.sha256) throw new FinanceCashError('not_found')
    return { file: { attachmentId, filename: file.attachment.filename, mime: file.attachment.mime,
      bytes: Buffer.from(retained.bytes) }, recheck: check }
  }
  return { file: undefined, recheck: check }
}

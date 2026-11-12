import type { Prisma, PrismaClient, PublicObjectPublication } from '@prisma/client'

import { acquireAdmissionLock } from '../admission-lock.js'
import { recordStorageStored } from '../storage-usage-ledger.js'

export const lockPublicObjects = (tx: Prisma.TransactionClient, organizationId: string): Promise<void> =>
  acquireAdmissionLock(tx, `storage:organization:${organizationId}`)

/** Reservation and settlement use the original operation attribution, including on recovery. */
export const settlePublicObject = async (
  tx: Prisma.TransactionClient, row: PublicObjectPublication, bytes: bigint,
): Promise<void> => {
  // Tombstones outlive organisations; their storage still needs erasing, but
  // a deleted tenant cannot own new accounting events.
  if (!await tx.organization.findUnique({ where: { id: row.organizationId }, select: { id: true } })) return
  const sum = await tx.storageUsageEvent.aggregate({ _sum: { deltaBytes: true }, where: {
    organizationId: row.organizationId, operation: { in: ['store.public', 'delete.public'] },
    metadata: { path: ['publicKey'], equals: row.publicKey },
  } })
  const delta = bytes - (sum._sum.deltaBytes ?? 0n)
  if (delta === 0n) return
  await recordStorageStored(tx, { attribution: {
    organizationId: row.organizationId, actorId: row.actorId, actorType: row.actorType,
    requestId: row.requestId, correlationId: row.correlationId,
  }, scope: { organizationId: row.organizationId }, deltaBytes: delta,
  operation: delta > 0n ? 'store.public' : 'delete.public', attachmentId: row.attachmentId,
  metadata: { publicKey: row.publicKey, publicationId: row.id, sha256: row.sha256 } })
}

/** Called under the quota lock before admission, and by maintenance after migration. */
export const reconcileLegacyPublicAccounting = async (tx: Prisma.TransactionClient, organizationId: string) => {
  const rows = await tx.publicObjectPublication.findMany({ where: { organizationId, accountingPending: true } })
  for (const row of rows) {
    await settlePublicObject(tx, row, row.sizeBytes)
    await tx.publicObjectPublication.update({ where: { id: row.id }, data: { accountingPending: false } })
  }
}

/** Post-migrate reconcile runs before compatible writers boot after the drain. */
export const reconcilePublicObjectAccounting = async (prisma: PrismaClient): Promise<void> => {
  for (;;) {
    const next = await prisma.publicObjectPublication.findFirst({ where: { accountingPending: true },
      select: { organizationId: true } })
    if (!next) return
    await prisma.$transaction(async (tx) => {
      await lockPublicObjects(tx, next.organizationId)
      await reconcileLegacyPublicAccounting(tx, next.organizationId)
    })
  }
}

/**
 * Signature publication and retirement share the same fence as cleanup. Only a
 * ready generation (or an already active, adopted key) may acquire a reference.
 * Expired/retired copies fall back to the existing API mirror, never resurrect.
 * The callback must only change database references, never perform object I/O.
 */
export const withSignaturePublicObjectReferences = async <T>(
  tx: Prisma.TransactionClient, organizationId: string, save: () => Promise<T>,
): Promise<T> => {
  await lockPublicObjects(tx, organizationId)
  await reconcileLegacyPublicAccounting(tx, organizationId)
  const result = await save()
  const images = await tx.emailSignatureImage.findMany({ where: { organizationId, publicKey: { not: null } } })
  const activeKeys: string[] = []
  for (const image of images) {
    const row = await tx.publicObjectPublication.findUnique({ where: { publicKey: image.publicKey! } })
    if (!row || row.organizationId !== organizationId || row.attachmentId !== image.attachmentId
      || !(row.state === 'active' || (row.state === 'ready' && row.expiresAt > new Date()))) {
      await tx.emailSignatureImage.update({ where: { id: image.id }, data: { publicKey: null } })
      continue
    }
    activeKeys.push(row.publicKey)
    await tx.publicObjectPublication.update({ where: { id: row.id }, data: { state: 'active' } })
  }
  await tx.publicObjectPublication.updateMany({ where: {
    organizationId, state: 'active', publicKey: { notIn: activeKeys },
  }, data: { state: 'retired', nextAttemptAt: new Date() } })
  return result
}

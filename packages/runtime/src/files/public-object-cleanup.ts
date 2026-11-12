import type { PrismaClient } from '@prisma/client'

import type { Storage } from '../storage/index.js'
import { lockPublicObjects, reconcileLegacyPublicAccounting, settlePublicObject } from './public-object-references.js'

import { assertPublicObjectKey } from './public-object-key.js'

const RETRY_MS = 5 * 60_000

export const createPublicObjectCleanup = (prisma: PrismaClient, storage: Storage) => {
  const clean = async (publicKey: string, organizationId: string, abandon = false): Promise<void> => {
    assertPublicObjectKey(publicKey, organizationId)
    const retired = await prisma.$transaction(async (tx) => {
      await lockPublicObjects(tx, organizationId)
      await reconcileLegacyPublicAccounting(tx, organizationId)
      const row = await tx.publicObjectPublication.findUnique({ where: { publicKey } })
      if (!row || row.organizationId !== organizationId) return null
      const referenced = await tx.emailSignatureImage.findFirst({ where: { organizationId, publicKey } })
      const pending = (row.state === 'preparing' || row.state === 'ready') && row.expiresAt > new Date()
      // Advancing the cursor even on failure keeps one broken object from
      // starving later rows. A killed process is retried after this interval.
      await tx.publicObjectPublication.update({ where: { id: row.id }, data: {
        nextAttemptAt: new Date(Date.now() + RETRY_MS),
        ...(!referenced && (!pending || abandon) ? { state: 'retired' } : {}),
      } })
      return referenced || (pending && !abandon) ? null : row
    })
    if (!retired) return
    // Retirement is irreversible. A delayed DELETE can only touch this exact
    // generation; a later save owns a different key. Never delete unknown keys.
    await storage.delete(publicKey)
    await prisma.$transaction(async (tx) => {
      await lockPublicObjects(tx, organizationId)
      await settlePublicObject(tx, retired, 0n)
    })
    // Keep the tombstone: an already dispatched PUT may complete arbitrarily
    // late, even after this DELETE. Repeated sweeps erase that orphan too.
  }

  const retryPublicObjectDeletions = async (): Promise<void> => {
    const rows = await prisma.publicObjectPublication.findMany({ where: { nextAttemptAt: { lte: new Date() } },
      orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }], take: 100 })
    for (const row of rows) {
      try { await clean(row.publicKey, row.organizationId) }
      catch { console.error('[public-object-cleanup] Retry failed', row.id) }
    }
  }
  return { clean, retryPublicObjectDeletions }
}

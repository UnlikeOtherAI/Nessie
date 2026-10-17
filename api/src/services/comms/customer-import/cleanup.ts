import type { PrismaClient } from '@prisma/client'

/** Independent of import requests: erase lapsed staging across API replicas under the maintenance sweep lock. */
export const sweepExpiredCustomerImports = async (prisma: { commsCustomerImportBatch: Pick<PrismaClient['commsCustomerImportBatch'], 'updateMany'> },
  now = new Date()): Promise<number> => {
  const expired = await prisma.commsCustomerImportBatch.updateMany({ where: {
    expiresAt: { lte: now }, stagingCiphertext: { not: null },
    OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
  }, data: { stagingCiphertext: null, state: 'expired', leaseToken: null, leaseUntil: null } })
  return expired.count
}

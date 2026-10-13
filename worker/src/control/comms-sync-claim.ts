import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

const LEASE_MS = 5 * 60_000

export const claimCommsSync = async (prisma: PrismaClient, id: string): Promise<string | null> => {
  const claimId = randomUUID()
  const now = new Date()
  const claimed = await prisma.commsConnection.updateMany({
    where: { id, status: 'active', OR: [{ syncClaimId: null }, { syncLeaseUntil: { lt: now } }] },
    data: { syncClaimId: claimId, syncLeaseUntil: new Date(now.getTime() + LEASE_MS) },
  })
  return claimed.count === 1 ? claimId : null
}

export const renewCommsSyncClaim = async (prisma: PrismaClient, id: string, claimId: string): Promise<void> => {
  const now = new Date()
  const renewed = await prisma.commsConnection.updateMany({
    where: { id, status: 'active', syncClaimId: claimId, syncLeaseUntil: { gt: now } },
    data: { syncLeaseUntil: new Date(now.getTime() + LEASE_MS) },
  })
  if (renewed.count !== 1) throw new Error('Communications sync ownership ended')
}

export const releaseCommsSync = async (prisma: PrismaClient, id: string, claimId: string): Promise<void> => {
  await prisma.commsConnection.updateMany({
    where: { id, syncClaimId: claimId }, data: { syncClaimId: null, syncLeaseUntil: null },
  })
}

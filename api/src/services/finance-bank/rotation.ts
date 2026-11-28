import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { countsFor, packedReplacement, rotatePages, type AtRestSecretRotationResult } from '../at-rest-secret-rotation-core.js'
import { finApiCustomerPurpose } from './finapi-customer.js'
import { bankCredentialPurpose } from './custody.js'

export async function rotateBankCredentials(prisma: PrismaClient, ring: EncryptionKeyRingInput,
  result: AtRestSecretRotationResult, batchSize: number) {
  await rotatePages('finance_bank_connections', async (after: string | null) => {
    const rows = await prisma.financeBankConnection.findMany({
      where: { credential: { not: null }, ...(after && { id: { gt: after } }) },
      orderBy: { id: 'asc' }, take: batchSize,
      select: { id: true, bookId: true, provider: true, environment: true, credential: true },
    })
    return rows.map(row => ({ id: row.id, row }))
  }, async row => {
    const credential = packedReplacement(ring, bankCredentialPurpose(row), row.credential!)
    const changed = await prisma.financeBankConnection.updateMany({
      where: { id: row.id, credential: row.credential }, data: { credential },
    })
    return changed.count === 1
  }, countsFor(result, 'finance_bank_connections'))
  type Key = { providerScope: string; userId: string }
  await rotatePages('finance_bank_provider_customers', async (after: Key | null) => {
    const rows = await prisma.financeBankProviderCustomer.findMany({
      where: { credential: { not: null }, ...(after && { OR: [
        { providerScope: { gt: after.providerScope } },
        { providerScope: after.providerScope, userId: { gt: after.userId } },
      ] }) },
      orderBy: [{ providerScope: 'asc' }, { userId: 'asc' }], take: batchSize,
      select: { providerScope: true, userId: true, customerId: true, credential: true },
    })
    return rows.map(row => ({ id: { providerScope: row.providerScope, userId: row.userId }, row }))
  }, async row => {
    const credential = packedReplacement(ring, finApiCustomerPurpose(row), row.credential!)
    const updated = await prisma.financeBankProviderCustomer.updateMany({
      where: { providerScope: row.providerScope, userId: row.userId, credential: row.credential }, data: { credential },
    })
    return updated.count === 1
  }, countsFor(result, 'finance_bank_provider_customers'))
}

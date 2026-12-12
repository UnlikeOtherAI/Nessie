import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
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
    const rows = await prisma.operationReceipt.findMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.FINANCE_BANK_PROVIDER_CUSTOMER,
        ...(after && { OR: [
          { scopeId: { gt: after.providerScope } },
          { scopeId: after.providerScope, operationKey: { gt: after.userId } },
        ] }),
      },
      orderBy: [{ scopeId: 'asc' }, { operationKey: 'asc' }], take: batchSize,
      select: { scopeId: true, operationKey: true, inputHash: true, payload: true },
    })
    return rows
      .flatMap(row => {
        const credential = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
          && typeof (row.payload as Record<string, unknown>).credential === 'string'
          ? String((row.payload as Record<string, unknown>).credential)
          : null
        if (!credential || !row.inputHash) return []
        return [{
          id: { providerScope: row.scopeId, userId: row.operationKey },
          row: { providerScope: row.scopeId, userId: row.operationKey, customerId: row.inputHash, credential },
        }]
      })
  }, async row => {
    const credential = packedReplacement(ring, finApiCustomerPurpose(row), row.credential)
    const updated = await prisma.operationReceipt.updateMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.FINANCE_BANK_PROVIDER_CUSTOMER,
        scopeId: row.providerScope,
        operationKey: row.userId,
        payload: { equals: { credential: row.credential } as Prisma.InputJsonValue },
      },
      data: { payload: { credential } },
    })
    return updated.count === 1
  }, countsFor(result, 'finance_bank_provider_customers'))
}

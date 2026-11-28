import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { countsFor, packedReplacement, rotatePages, type AtRestSecretRotationResult } from '../at-rest-secret-rotation-core.js'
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
}

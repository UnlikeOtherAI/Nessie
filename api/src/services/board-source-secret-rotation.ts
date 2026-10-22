import type { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, toEncryptionKeyRing, type EncryptionKeyRingInput } from '@nessie/runtime'
import { packedReplacement, rotatePages, countsFor,
  type AtRestSecretRotationResult } from './at-rest-secret-rotation-core.js'

/** All historical epochs remain encrypted under a retireable deployment key ring. */
export const rotateBoardSourceEpochSecrets = async (
  prisma: PrismaClient, encryption: EncryptionKeyRingInput, batchSize: number, result: AtRestSecretRotationResult,
): Promise<void> => {
  const keyRing = toEncryptionKeyRing(encryption)
  await rotatePages('board_source_authority_epochs', async after => (await prisma.boardSourceAuthorityEpoch.findMany({
    ...(after ? { where: { id: { gt: after } } } : {}), orderBy: { id: 'asc' }, take: batchSize,
    select: { id: true, accessTokenCiphertext: true, refreshTokenCiphertext: true },
  })).map(row => ({ id: row.id, row })), async row => {
    const accessTokenCiphertext = packedReplacement(encryption,
      AT_REST_SECRET_PURPOSE.boardSourceCredential, row.accessTokenCiphertext)
    const refreshTokenCiphertext = row.refreshTokenCiphertext ? packedReplacement(encryption,
      AT_REST_SECRET_PURPOSE.boardSourceCredential, row.refreshTokenCiphertext) : null
    const updated = await prisma.boardSourceAuthorityEpoch.updateMany({ where: { id: row.id,
      accessTokenCiphertext: row.accessTokenCiphertext, refreshTokenCiphertext: row.refreshTokenCiphertext },
    data: { accessTokenCiphertext, refreshTokenCiphertext, keyVersion: keyRing.activeVersion } })
    return updated.count === 1
  }, countsFor(result, 'board_source_authority_epochs'))
}

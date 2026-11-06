import type { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, toEncryptionKeyRing, type EncryptionKeyRingInput } from '@nessie/runtime'
import { countsFor, packedReplacement, rotatePages, type AtRestSecretRotationResult } from './at-rest-secret-rotation-core.js'

export const rotateWhatsAppSecrets = async (prisma: PrismaClient, encryption: EncryptionKeyRingInput,
  batchSize: number, result: AtRestSecretRotationResult): Promise<void> => {
  await rotatePages('comms_whatsapp_businesses', async after =>
    (await prisma.commsWhatsAppBusiness.findMany({ where: { authTokenCiphertext: { not: null },
      ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: batchSize,
    select: { id: true, authTokenCiphertext: true } })).map(row => ({ id: row.id, row })), async row => {
    if (!row.authTokenCiphertext) return true
    const ciphertext = packedReplacement(encryption,
      AT_REST_SECRET_PURPOSE.commsWhatsAppCredential, row.authTokenCiphertext)
    const changed = await prisma.commsWhatsAppBusiness.updateMany({ where: {
      id: row.id, authTokenCiphertext: row.authTokenCiphertext,
    }, data: { authTokenCiphertext: ciphertext, keyVersion: toEncryptionKeyRing(encryption).activeVersion } })
    return changed.count === 1
  }, countsFor(result, 'comms_whatsapp_businesses'))
}

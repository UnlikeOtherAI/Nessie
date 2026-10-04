import type { Prisma } from '@prisma/client'
import { decryptWithKeyRing, toEncryptionKeyRing, type EncryptionKeyRingInput } from '@nessie/runtime'
import { revokeUoaRefreshFamily } from './uoa-debug-login.js'

export type BeforeRefreshFamilyRevocation = (tx: Prisma.TransactionClient, familyId: string) => Promise<void>

/** Called under the local family lock before erasing its sole upstream credential. */
export const uoaFamilyLogout = (encryption: EncryptionKeyRingInput): BeforeRefreshFamilyRevocation =>
  async (tx, familyId) => {
    const credential = await tx.uoaSessionCredential.findUnique({ where: { familyId } })
    if (!credential) return
    const refreshToken = decryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.refresh', {
      authTag: credential.refreshTokenAuthTag, ciphertext: credential.refreshTokenCiphertext,
      iv: credential.refreshTokenIv,
    }).plaintext
    await revokeUoaRefreshFamily({ configUrl: credential.configUrl, refreshToken })
  }

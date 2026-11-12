import type { PrismaClient } from '@prisma/client'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'

const PURPOSE = 'trigger.webhook'
const configuredRing = (): EncryptionKeyRingInput => {
  const config = loadConfig()
  return resolveEncryptionKeyRing(config, config.auth.secret)
}

/** All trigger signing credentials share one authenticated encryption boundary. */
export const sealTriggerSigningSecret = (secret: string, encryption = configuredRing()): string =>
  sealSecret(encryption, secret, PURPOSE)

export const openTriggerSigningSecret = (ciphertext: string, encryption = configuredRing()): string =>
  openSecret(encryption, ciphertext, PURPOSE)

/**
 * Offline plaintext migration and online key rotation use the same CAS writer.
 * Stop old writers for the initial migration. Readers never accept plaintext.
 */
export const rotateTriggerSigningSecrets = async (
  prisma: Pick<PrismaClient, 'agentTrigger'>,
  encryption: EncryptionKeyRingInput,
  batchSize = 100,
): Promise<{ rotated: number; conflicts: number }> => {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new Error('INVALID_BATCH_SIZE')
  const counts = { rotated: 0, conflicts: 0 }
  let after: string | undefined
  for (;;) {
    const rows = await prisma.agentTrigger.findMany({
      where: { ...(after ? { id: { gt: after } } : {}),
        OR: [{ signingSecret: { not: null } }, { signingSecretCiphertext: { not: null } }] },
      select: { id: true, signingSecret: true, signingSecretCiphertext: true }, orderBy: { id: 'asc' }, take: batchSize,
    })
    if (!rows.length) return counts
    for (const row of rows) {
      try {
        if (row.signingSecret !== null && row.signingSecretCiphertext !== null) {
          throw new Error('TRIGGER_SIGNING_SECRET_AMBIGUOUS')
        }
        const plaintext = row.signingSecretCiphertext !== null
          ? openTriggerSigningSecret(row.signingSecretCiphertext, encryption) : row.signingSecret!
        const updated = await prisma.agentTrigger.updateMany({
          where: { id: row.id, signingSecret: row.signingSecret, signingSecretCiphertext: row.signingSecretCiphertext },
          data: { signingSecret: null, signingSecretCiphertext: sealTriggerSigningSecret(plaintext, encryption) },
        })
        if (updated.count === 1) counts.rotated += 1
        else counts.conflicts += 1
      } catch {
        // Prisma errors can include the plaintext CAS predicate. Never propagate them.
        throw new Error('TRIGGER_SIGNING_SECRET_ROTATION_FAILED')
      }
    }
    after = rows.at(-1)!.id
  }
}

import type { PrismaClient, Prisma } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { readSecretVaultAuthority, SecretVaultAuthorityError,
  type SecretVaultAuthority } from './secret-vault-authority/context.js'
import { secretInTeamWhere, vaultSecretName } from './secret-vault-write.js'
import { InfisicalVault } from './infisical-vault.js'

type Db = PrismaClient | Prisma.TransactionClient

/** Visibility, management and organisation-admin status never imply use. */
export const requireSessionSecretUse = async (prisma: Db, authority: SecretVaultAuthority, secretId: string) => {
  const standing = await readSecretVaultAuthority(prisma, authority)
  const secret = await prisma.secret.findFirst({ where: {
    id: secretId, status: 'active', AND: [await secretInTeamWhere({ prisma, authority })],
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  } })
  if (!secret) throw new SecretVaultAuthorityError()
  const owner = secret.scopeType === 'personal' && secret.scopeId === standing.actorId
    && secret.ownerUoaSubject === standing.subject
  if (!owner && !await prisma.secretGrant.findFirst({ where: {
    secretId, principalType: 'user', principalId: standing.actorId, principalUoaSubject: standing.subject,
    permissions: { has: 'use' }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  }, select: { id: true } })) throw new SecretVaultAuthorityError()
  return secret
}

/** Server-internal only. Invoke inside the admitted one-use delivery transaction,
 * then recheck target authority and persist the offer fence before publication.
 * No raw-value API or model-facing result exists here.
 */
export const sealSessionSecretUse = async (input: {
  prisma: Db; authority: SecretVaultAuthority; secretId: string; encryption: EncryptionKeyRingInput
}): Promise<string> => {
  const secret = await requireSessionSecretUse(input.prisma, input.authority, input.secretId)
  const sealed = await new InfisicalVault().sealSessionValue({
    name: vaultSecretName(secret.reference), vaultReference: secret.vaultReference, encryption: input.encryption,
    namespace: { organizationId: secret.organizationId, scopeType: secret.scopeType, scopeId: secret.scopeId },
  })
  const current = await requireSessionSecretUse(input.prisma, input.authority, input.secretId)
  if (current.updatedAt.getTime() !== secret.updatedAt.getTime()
    || current.vaultReference !== secret.vaultReference) throw new SecretVaultAuthorityError()
  return sealed
}

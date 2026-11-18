import type { Secret } from '@prisma/client'

import { SecretRecordSchema } from '../contracts/secrets.js'
import { sendApiError } from '../lib/api.js'
import { InfisicalVaultError } from '../services/infisical-vault.js'
import type { SecretVaultAuthority, VaultAuthorityDb } from '../services/secret-vault-authority/context.js'
import { secretInTeamWhere } from '../services/secret-vault-write.js'
import { infisicalSecretVault, type SecretVaultProvider } from '../services/secret-vault.js'

/** Metadata only: the value, ciphertext and vault location never enter this shape. */
export const publicSecret = (secret: Pick<Secret, 'reference' | 'name' | 'description' | 'provider' | 'userName'
  | 'webAddress' | 'note' | 'scopeType' | 'scopeId' | 'locked' | 'rotatedAt' | 'expiresAt' | 'status'
  | 'createdAt' | 'updatedAt'>, viewerMayManage: boolean) => SecretRecordSchema.parse({
  reference: secret.reference,
  name: secret.name,
  description: secret.description,
  provider: secret.provider,
  userName: secret.userName,
  webAddress: secret.webAddress,
  note: secret.note,
  scopeType: secret.scopeType,
  scopeId: secret.scopeId,
  locked: secret.locked,
  rotatedAt: secret.rotatedAt?.toISOString() ?? null,
  expiresAt: secret.expiresAt?.toISOString() ?? null,
  status: secret.status,
  createdAt: secret.createdAt.toISOString(),
  updatedAt: secret.updatedAt.toISOString(),
  viewerMayManage,
})

/**
 * A vault failure, said in a fixed sentence chosen by its code — never the
 * error's own message. Every message the vault adapters build today is a
 * literal, but the response must not depend on that: a later message built
 * from a path, a token or a value read back would otherwise reach the person.
 */
export const sendVaultError = (reply: Parameters<typeof sendApiError>[0], error: unknown): boolean => {
  if (!(error instanceof InfisicalVaultError)) return false
  if (error.code === 'NOT_CONFIGURED') {
    sendApiError(reply, 503, 'SECRETS_NOT_CONFIGURED', 'Secrets are not configured for this deployment.')
  } else {
    sendApiError(reply, 502, 'VAULT_UNAVAILABLE', 'The vault could not complete this operation.')
  }
  return true
}

/** One secret of the admitted team by its reference; another team's is not found. */
export const findSecretInTeam = async (
  prisma: VaultAuthorityDb, authority: SecretVaultAuthority, organizationId: string, reference: string,
): Promise<Secret | null> => prisma.secret.findFirst({
  where: { organizationId, reference, AND: [await secretInTeamWhere({ authority, prisma })] },
})

/** A secret that can still be used: not revoked, and not past its expiry. */
export const secretIsLive = (secret: Pick<Secret, 'status' | 'expiresAt'>): boolean =>
  secret.status === 'active' && (!secret.expiresAt || secret.expiresAt.getTime() > Date.now())

/** The server's vault; a route test that builds no server context gets Infisical, as production without memory. */
export const secretVaultOf = (deps: { secretVault?: SecretVaultProvider }): SecretVaultProvider =>
  deps.secretVault ?? infisicalSecretVault

import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from './uoa-org-request.js'
import type { PrismaClient } from '@prisma/client'
import { decryptWithKeyRing, type EncryptionKeyRingInput, toEncryptionKeyRing } from './secret-crypto.js'

export type UoaAssuranceScope = {
  subject: string; organizationId: string; teamId: string; tokenVersion: number
  assuranceCredentialId?: string
  clientDomain?: string
}

type CustodyStore = Pick<PrismaClient, 'uoaAssuranceCredential'>
let custody: { prisma: CustodyStore; encryption: EncryptionKeyRingInput } | undefined

/** Startup injects the same independent key ring in API and embedded/standalone worker. */
export const configureUoaAssuranceCustody = (
  prisma: CustodyStore, encryption: EncryptionKeyRingInput,
): void => { custody = { prisma, encryption } }

export class UoaAssuranceUnavailableError extends UoaOrgRequestUnavailableError {}

/** Resolve only exact immutable provenance; never borrow another family's current proof. */
export const resolveUoaAssuranceReference = async (scope: UoaAssuranceScope): Promise<string | undefined> => {
  if (!scope.assuranceCredentialId) return undefined // Legacy proof is refused by UOA's advertised minimum.
  if (!custody) throw new UoaAssuranceUnavailableError('UOA_ASSURANCE_CUSTODY_UNAVAILABLE')
  const row = await custody.prisma.uoaAssuranceCredential.findUnique({
    where: { id: scope.assuranceCredentialId },
  })
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()
    || row.subject !== scope.subject || row.organizationId !== scope.organizationId
    || row.teamId !== scope.teamId || row.tokenVersion !== scope.tokenVersion
    || (scope.clientDomain !== undefined && row.clientDomain !== scope.clientDomain)) {
    throw new UoaOrgRequestRejectedError('UOA_ASSURANCE_REQUIRED', 403, 'SSO_TEAM_REAUTH_REQUIRED')
  }
  try {
    return decryptWithKeyRing(toEncryptionKeyRing(custody.encryption), 'uoa.assurance', {
      ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag,
    }).plaintext
  } catch { throw new UoaAssuranceUnavailableError('UOA_ASSURANCE_CUSTODY_INVALID') }
}

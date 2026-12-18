import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from './uoa-org-request.js'
import type { PrismaClient } from '@prisma/client'
import { decryptWithKeyRing, type EncryptionKeyRingInput, toEncryptionKeyRing } from './secret-crypto.js'
import { agentGrantReference } from './uoa-proof-claims.js'

export type UoaAssuranceScope = {
  subject: string; organizationId: string; teamId: string; tokenVersion: number
  assuranceCredentialId?: string
  clientDomain?: string
}

type CustodyStore = Pick<PrismaClient, 'uoaAssuranceCredential'>
export type UoaAssuranceResolver = (scope: UoaAssuranceScope, custody?: CustodyStore) => Promise<string>

export class UoaAssuranceUnavailableError extends UoaOrgRequestUnavailableError {}

/** Resolve only exact immutable provenance; never borrow another family's current proof. */
export const createUoaAssuranceResolver = (
  prisma: CustodyStore, encryption: EncryptionKeyRingInput,
): UoaAssuranceResolver => async (scope, custody) => {
  if (!scope.assuranceCredentialId) throw new UoaOrgRequestRejectedError('UOA_ASSURANCE_REQUIRED', 403)
  const row = await (custody ?? prisma).uoaAssuranceCredential.findUnique({
    where: { id: scope.assuranceCredentialId },
  })
  if (!row || row.id !== scope.assuranceCredentialId || row.revokedAt || row.expiresAt.getTime() <= Date.now()
    || row.subject !== scope.subject || (!(row.kind === 'agent_grant' && row.allTeams)
      && (row.organizationId !== scope.organizationId || row.teamId !== scope.teamId))
        || row.tokenVersion !== scope.tokenVersion
    || (scope.clientDomain !== undefined && row.clientDomain !== scope.clientDomain)) {
    throw new UoaOrgRequestRejectedError('UOA_ASSURANCE_REQUIRED', 403, 'SSO_TEAM_REAUTH_REQUIRED')
  }
  let plaintext: string
  try {
    plaintext = decryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', {
      ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag,
    }).plaintext
  } catch { throw new UoaAssuranceUnavailableError('UOA_ASSURANCE_CUSTODY_INVALID') }
  // A connected program's grant resolves to a reference only `uoaProofClaims` turns into a claim.
  return row.kind === 'agent_grant' ? agentGrantReference(plaintext) : plaintext
}


/** Callers must supply the resolver owned by their app/worker instance. */
export const resolveUoaAssuranceReference = async (
  scope: UoaAssuranceScope, resolver?: UoaAssuranceResolver, custody?: CustodyStore,
): Promise<string | undefined> => {
  if (!scope.assuranceCredentialId) return undefined // UOA's server minimum controls legacy admission.
  if (!resolver) throw new UoaAssuranceUnavailableError('UOA_ASSURANCE_CUSTODY_UNAVAILABLE')
  return resolver(scope, custody)
}

export type UoaCustodyCheck =
  | { ok: true; reference: string | undefined }
  | { ok: false; decision: { status: 'denied'; interactionRequired: true } | { status: 'unavailable' } }

/**
 * `resolveUoaAssuranceReference` as an admission decision: a refusal asks the
 * person to sign in again, an outage is unavailable, anything else is a bug.
 */
export const checkUoaCustody = async (
  scope: UoaAssuranceScope, resolver?: UoaAssuranceResolver, custody?: CustodyStore,
): Promise<UoaCustodyCheck> => {
  try {
    return { ok: true, reference: await resolveUoaAssuranceReference(scope, resolver, custody) }
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError) {
      return { ok: false, decision: { status: 'denied', interactionRequired: true } }
    }
    if (error instanceof UoaOrgRequestUnavailableError) return { ok: false, decision: { status: 'unavailable' } }
    throw error
  }
}

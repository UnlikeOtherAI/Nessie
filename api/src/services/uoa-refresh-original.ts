import type { Prisma, UoaAssuranceCredential } from '@prisma/client'
import { decryptWithKeyRing, toEncryptionKeyRing, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { UoaAssuranceInput } from './uoa-assurance.js'

export class UoaRefreshOriginalError extends Error {}

type BoundRefreshOriginal = UoaAssuranceCredential & { clientDomain: string }

export type UoaRefreshRequest = {
  configUrl: string
  expectedIdentity: UoaSessionIdentity
  expectedAssurance?: UoaAssuranceInput
  refreshToken: string
  userId: string
  localeToWrite?: string
  teamSwitch?: Pick<UoaSessionIdentity, 'organizationId' | 'teamId'>
}

export const sameOriginalAssurance = (
  expected: UoaAssuranceInput | undefined, actual: UoaAssuranceInput | undefined,
): boolean =>
  !expected || !actual ? expected === actual : expected.assuranceId === actual.assuranceId
    && expected.reference === actual.reference && expected.expiresAt.getTime() === actual.expiresAt.getTime()
    && expected.clientDomain === actual.clientDomain
    && (expected.connectionId ?? null) === (actual.connectionId ?? null)

/** Original custody is loaded, never manufactured by an ordinary refresh. */
export const loadBoundRefreshOriginal = async (
  db: Pick<Prisma.TransactionClient, 'uoaAssuranceCredential'>,
  input: { identity: UoaSessionIdentity; familyId: string; now: Date },
): Promise<BoundRefreshOriginal | undefined> => {
  const id = input.identity.assuranceCredentialId
  if (!id) return undefined
  const stored = await db.uoaAssuranceCredential.findUnique({ where: { id } })
  if (!stored || stored.familyId !== input.familyId || stored.revokedAt || !stored.clientDomain
    || stored.expiresAt.getTime() <= input.now.getTime() || stored.subject !== input.identity.subject
    || stored.organizationId !== input.identity.organizationId || stored.teamId !== input.identity.teamId
    || stored.tokenVersion !== input.identity.tokenVersion) throw new UoaRefreshOriginalError('UOA_REFRESH_ORIGINAL_UNAVAILABLE')
  return { ...stored, clientDomain: stored.clientDomain }
}

export const loadRefreshOriginal = async (
  db: Pick<Prisma.TransactionClient, 'uoaAssuranceCredential'>,
  input: { identity: UoaSessionIdentity; familyId: string; encryption: EncryptionKeyRingInput; now: Date },
): Promise<{ proof: UoaAssuranceInput; stored: UoaAssuranceCredential } | undefined> => {
  const stored = await loadBoundRefreshOriginal(db, input)
  if (!stored) return undefined
  const id = stored.id
  let reference: string
  try {
    reference = decryptWithKeyRing(toEncryptionKeyRing(input.encryption), 'uoa.assurance', {
      ciphertext: stored.ciphertext, iv: stored.iv, authTag: stored.authTag,
    }).plaintext
  } catch { throw new UoaRefreshOriginalError('UOA_REFRESH_ORIGINAL_INVALID') }
  return { stored, proof: { id, reference, assuranceId: stored.assuranceId, expiresAt: stored.expiresAt,
    clientDomain: stored.clientDomain, ...(stored.connectionId ? { connectionId: stored.connectionId } : {}) } }
}

/** Lock and compare the original again inside successor publication, including concurrent revocation. */
export const fenceRefreshOriginal = async (
  db: Pick<Prisma.TransactionClient, 'uoaAssuranceCredential'>,
  input: { identity: UoaSessionIdentity; familyId: string; encryption: EncryptionKeyRingInput;
    expected: UoaAssuranceInput | undefined; now: Date },
): Promise<void> => {
  const current = await loadRefreshOriginal(db, input)
  if (!sameOriginalAssurance(input.expected, current?.proof)
    || input.expected?.id !== current?.proof.id) throw new UoaRefreshOriginalError('UOA_REFRESH_ORIGINAL_CHANGED')
  if (!current) return
  const row = current.stored
  const locked = await db.uoaAssuranceCredential.updateMany({ where: {
    id: row.id, familyId: input.familyId, revokedAt: null, expiresAt: row.expiresAt,
    subject: row.subject, organizationId: row.organizationId, teamId: row.teamId,
    tokenVersion: row.tokenVersion, assuranceId: row.assuranceId,
    clientDomain: row.clientDomain, connectionId: row.connectionId,
    ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag,
  }, data: { familyId: input.familyId } })
  if (locked.count !== 1) throw new UoaRefreshOriginalError('UOA_REFRESH_ORIGINAL_CHANGED')
}

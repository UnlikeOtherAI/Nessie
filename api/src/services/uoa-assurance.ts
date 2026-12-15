import type { UoaSessionExchange } from './uoa-session.js'
import { resolveExternalTeamSelection } from './identity-display.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { encryptWithKeyRing, toEncryptionKeyRing, type EncryptionKeyRingInput } from '@nessie/runtime'

export type UoaAssuranceInput = { id: string; assuranceId: string; reference: string; expiresAt: Date;
  clientDomain: string; connectionId?: string }

/** Called inside the same transaction that publishes a refresh family/successor. */
export const persistUoaAssurance = async (
  tx: Pick<Prisma.TransactionClient, 'uoaAssuranceCredential'>, identity: UoaSessionIdentity,
  proof: UoaAssuranceInput | undefined, encryption: EncryptionKeyRingInput, familyId?: string,
): Promise<void> => {
  if (!proof && !identity.assuranceCredentialId) return
  if (!proof || proof.id !== identity.assuranceCredentialId || identity.tokenVersion === null
    || proof.expiresAt.getTime() <= Date.now()) throw new Error('UOA_ASSURANCE_BINDING_INVALID')
  const sealed = encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', proof.reference)
  await tx.uoaAssuranceCredential.upsert({ where: { id: proof.id }, update: {}, create: {
    id: proof.id, familyId, clientDomain: proof.clientDomain, connectionId: proof.connectionId,
    assuranceId: proof.assuranceId, subject: identity.subject,
    organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    ciphertext: sealed.ciphertext, iv: sealed.iv, authTag: sealed.authTag, expiresAt: proof.expiresAt,
  } })
  if (familyId) {
    const bound = await tx.uoaAssuranceCredential.updateMany({ where: { id: proof.id,
      subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
      tokenVersion: identity.tokenVersion, clientDomain: proof.clientDomain, assuranceId: proof.assuranceId,
      OR: [{ familyId: null }, { familyId }],
    }, data: { familyId } })
    if (bound.count !== 1) throw new Error('UOA_ASSURANCE_FAMILY_CONFLICT')
  }
}

/** A verified exchange may be admitted only after its confidential custody commits.
 * This creates no local session, membership or entitlement; failed logins leave
 * an expiring encrypted reference, never authority to act without UOA admission. */
export const persistUoaExchangeAssurance = async (
  prisma: PrismaClient, exchange: UoaSessionExchange, encryption: EncryptionKeyRingInput,
): Promise<void> => {
  if (!exchange.assurance) return
  const team = resolveExternalTeamSelection(exchange.identity.team)
  if (!team.organizationId || !team.teamId) throw new Error('UOA_ASSURANCE_BINDING_INVALID')
  await persistUoaAssurance(prisma, { subject: exchange.identity.externalSubject,
    organizationId: team.organizationId, teamId: team.teamId,
    tokenVersion: exchange.identity.uoaTokenVersion,
    assuranceCredentialId: exchange.identity.assuranceCredentialId }, exchange.assurance, encryption)
}

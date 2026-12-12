import type { PrismaClient } from '@prisma/client'
import { UoaSessionIdentitySchema, type UoaSessionIdentity } from '@nessie/schemas'
import { listOpenUoaSignIns, type UoaOpenSignInStore } from './uoa-open-sign-ins.js'

export type UoaPersonStandInStore = UoaOpenSignInStore & Pick<PrismaClient, 'executor'>
export type UoaPersonStandInScope = {
  /** Local organization, team and user IDs, as a saved origin records them. */
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity: UoaSessionIdentity
}

/** The most computers one person's stand-in search reads. */
const COMPUTER_LIMIT = 20

const sameEpoch = (saved: UoaSessionIdentity, candidate: Omit<UoaSessionIdentity, 'assuranceCredentialId'>) =>
  candidate.subject === saved.subject && candidate.organizationId === saved.organizationId
  && candidate.teamId === saved.teamId && candidate.tokenVersion === saved.tokenVersion

/**
 * A saved owner or author proof names a person, not one login
 * (docs/standards/uoa-session-assurance.md#saved-proofs-name-a-person).
 *
 * While the saved proof is live it is used as it is. Once it has expired, been
 * revoked or been erased, the same person's other live custody in the same UOA
 * organisation, team and token epoch stands in for it: first the grant a
 * computer they paired holds (kept alive by that computer's own heartbeat),
 * then their newest open sign-in. With neither, the saved proof is returned and
 * admission refuses it as before.
 *
 * Choosing a stand-in grants nothing. The caller still runs live admission on
 * it, so a token-epoch bump (sign-out everywhere, password reset, 2FA change),
 * removal from the team or organisation, or UOA refusing the stand-in still ends
 * the work. A different epoch, team or person never stands in.
 */
export const resolveUoaPersonStandIn = async (
  db: UoaPersonStandInStore, scope: UoaPersonStandInScope, now = new Date(),
): Promise<UoaSessionIdentity> => {
  const saved = scope.uoaIdentity
  if (!saved.assuranceCredentialId || saved.tokenVersion === null) return saved
  const custody = await db.uoaAssuranceCredential.findUnique({ where: { id: saved.assuranceCredentialId },
    select: { revokedAt: true, expiresAt: true } })
  if (custody && !custody.revokedAt && custody.expiresAt.getTime() > now.getTime()) return saved
  const computers = await db.executor.findMany({ where: { pairingOwnerUserId: scope.userId,
    organizationId: scope.organizationId, scopeKind: 'private', removedAt: null, status: { not: 'revoked' },
    pairingUoaIdentity: { path: ['subject'], equals: saved.subject } },
  select: { pairingUoaIdentity: true }, orderBy: { id: 'asc' }, take: COMPUTER_LIMIT })
  const grantIds = computers.flatMap((computer) => {
    const identity = UoaSessionIdentitySchema.safeParse(computer.pairingUoaIdentity)
    return identity.success && identity.data.assuranceCredentialId && sameEpoch(saved, identity.data)
      ? [identity.data.assuranceCredentialId] : []
  })
  if (grantIds.length) {
    const grant = await db.uoaAssuranceCredential.findFirst({ where: { id: { in: grantIds }, kind: 'agent_grant',
      allTeams: false, subject: saved.subject, organizationId: saved.organizationId, teamId: saved.teamId,
      tokenVersion: saved.tokenVersion, revokedAt: null, expiresAt: { gt: now } },
    orderBy: [{ expiresAt: 'desc' }, { id: 'asc' }], select: { id: true } })
    if (grant) return { ...saved, assuranceCredentialId: grant.id }
  }
  const open = (await listOpenUoaSignIns(db, { organizationId: scope.organizationId, teamId: scope.teamId,
    userId: scope.userId }, now)).find((identity) => sameEpoch(saved, identity))
  return open ?? saved
}

/** Only an application's full database client can look a stand-in up; a narrower one keeps the saved proof. */
export const uoaPersonStandInStore = (db: unknown): UoaPersonStandInStore | null => {
  const store = db as Partial<Record<keyof UoaPersonStandInStore,
    { findFirst?: unknown; findMany?: unknown; findUnique?: unknown }>> | null | undefined
  return store && typeof store.executor?.findMany === 'function'
    && typeof store.uoaAssuranceCredential?.findUnique === 'function'
    && typeof store.uoaAssuranceCredential.findFirst === 'function'
    && typeof store.uoaSessionCredential?.findMany === 'function'
    && typeof store.authSession?.findMany === 'function'
    && typeof store.organization?.findUnique === 'function'
    && typeof store.team?.findFirst === 'function'
    && typeof store.user?.findUnique === 'function'
    ? db as UoaPersonStandInStore : null
}
